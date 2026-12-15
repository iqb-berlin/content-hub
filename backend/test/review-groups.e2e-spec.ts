import { ReviewItemCatalogService } from "../src/files/review-item-catalog.service";
import { Test } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { DataSource } from "typeorm";
import * as request from "supertest";
import {
  AccessModel,
  Ap,
  ApFile,
  ApItemRowNumber,
  ApRole,
  CommentTargetType,
  ApAccessConfig,
  ApUserRole,
  ApCredential,
  User,
  Comment,
} from "../src/database/entities";
import { CommentCategories1789700000000 } from "../src/database/migrations/1789700000000-CommentCategories";
import { CommentVotes1789500000000 } from "../src/database/migrations/1789500000000-CommentVotes";
import { ReviewVisibilityGroups1789400000000 } from "../src/database/migrations/1789400000000-ReviewVisibilityGroups";
import { ReviewManifestService } from "../src/review/review-manifest.service";
import { ReviewReadinessService } from "../src/review/review-readiness.service";
import { UnitParserService } from "../src/files/unit-parser.service";

import { mkdtemp, rename, writeFile, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { CommentsService } from "../src/comments/comments.service";
import { ReviewPolicyService } from "../src/comments/review-policy.service";
import { FileCatalogCache } from "../src/files/file-catalog.cache";
import { ItemRowNumberingService } from "../src/files/item-row-numbering.service";
import { ItemListParser } from "../src/files/item-list.parser";
import { NumberedItemListCache } from "../src/files/numbered-item-list.cache";
import { UnitViewResolver } from "../src/files/unit-view.resolver";
import { ItemExplorerStateService } from "../src/item-explorer/item-explorer-state.service";

describe("Review visibility, groups and synchronization API", () => {
  jest.setTimeout(60000);
  let app: INestApplication, db: DataSource, server: any;
  let apId: string, configId: string, config: any;
  let manager: string;
  const actors: { token: string; id: string; kind: "user" | "credential" }[] =
    [];
  const headers = (token: string) => ({ Authorization: `Bearer ${token}` });
  const api = () => `/api/ap/${apId}/review/comments`;
  const configApi = () => `/api/view/ap/${apId}/review/config`;
  const item = { targetType: "ITEM", unitId: "U", itemId: "I" };
  async function saveConfig(changes: any = {}) {
    const response = await request(server)
      .put(configApi())
      .set(headers(manager))
      .send({ ...config, ...changes })
      .expect(200);
    config = response.body;
    return config;
  }

  async function readExport(
    token: string,
    path: string,
    filters: Record<string, string> = {},
  ) {
    const result = await request(server)
      .get(path)
      .query(filters)
      .set(headers(token))
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => done(null, Buffer.concat(chunks)));
      })
      .expect("Content-Disposition", /attachment;/)
      .expect(200);
    const ExcelJS = await import("exceljs");
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(result.body);
    return JSON.stringify(workbook.worksheets[0].getSheetValues());
  }

  function realItemParser(dataSource: DataSource, catalog: FileCatalogCache) {
    return new UnitParserService(
      dataSource.getRepository(ApFile),
      dataSource.getRepository(Ap),
      dataSource.getRepository(ApAccessConfig),
      new ItemRowNumberingService(dataSource.getRepository(ApItemRowNumber)),
      app.get(ItemExplorerStateService),
      catalog,
      new ItemListParser(),
      new NumberedItemListCache(),
      app.get(UnitViewResolver),
    );
  }

  beforeAll(async () => {
    if (
      process.env.NODE_ENV !== "test" ||
      !process.env.DB_DATABASE?.includes("e2e")
    )
      throw new Error("Isolated e2e database required");
    const { AppModule } = await import("../src/app.module");
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ReviewManifestService)
      .useValue({
        getManifest: async () => ({
          booklets: [{ id: "B", name: "Booklet", units: [] }],
          units: [{ id: "U", items: [{ id: "I" }] }],
          issues: [],
        }),
      })
      .overrideProvider(ReviewReadinessService)
      .useValue({
        check: async () => ({
          status: "READY",
          checkedAt: new Date().toISOString(),
          blockers: [],
          warnings: [],
          summary: {
            totalFiles: 0,
            validFiles: 0,
            invalidFiles: 0,
            bookletCount: 1,
            unitCount: 1,
          },
        }),
      })
      .overrideProvider(UnitParserService)
      .useValue({
        getItemListFromFiles: async () => ({
          items: [{ unitId: "U", itemId: "I" }],
          codingSchemes: { U: {} },
        }),
        invalidateFileCaches: () => undefined,
      })
      .compile();
    app = module.createNestApplication();
    app.useLogger(["error"]);
    app.setGlobalPrefix("api");
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    server = app.getHttpServer();
    db = app.get(DataSource);
    // Exercise the actual migration in a separate schema, including pre-existing rows.
    const runner = db.createQueryRunner();
    await runner.connect();
    const schema = `review_migration_${Date.now()}`;
    try {
      await runner.query(`CREATE SCHEMA "${schema}"`);
      await runner.query(`SET search_path TO "${schema}"`);
      await runner.query(
        `CREATE TABLE acp_access_configs (acp_id uuid PRIMARY KEY, feature_config jsonb NOT NULL DEFAULT '{}')`,
      );
      await runner.query(
        `CREATE TABLE comments (id uuid PRIMARY KEY, acp_id uuid, comment_text text)`,
      );
      await runner.query(
        `INSERT INTO acp_access_configs VALUES ('10000000-0000-4000-8000-000000000001', '{"enableReview":false,"commentVisibilityMode":"PRIVATE"}')`,
      );
      await runner.query(
        `INSERT INTO comments VALUES ('10000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'Preserved')`,
      );
      const migration = new ReviewVisibilityGroups1789400000000();
      await migration.up(runner);
      expect(
        (await runner.query(`SELECT comment_text, group_id FROM comments`))[0],
      ).toEqual({ comment_text: "Preserved", group_id: null });
      expect(
        (
          await runner.query(
            `SELECT review_groups, review_config_version, review_revision, feature_config FROM acp_access_configs`,
          )
        )[0],
      ).toMatchObject({
        review_groups: [],
        review_config_version: 1,
        review_revision: "0",
        feature_config: {
          enableReview: false,
          commentVisibilityMode: "PRIVATE",
        },
      });
      await runner.startTransaction();
      await runner.query(`UPDATE comments SET comment_text = 'Rolled back'`);
      expect(
        (
          await runner.query(`SELECT review_revision FROM acp_access_configs`)
        )[0].review_revision,
      ).toBe("1");
      await runner.rollbackTransaction();
      expect(
        (
          await runner.query(`SELECT review_revision FROM acp_access_configs`)
        )[0].review_revision,
      ).toBe("0");
      await migration.down(runner);
      expect(
        (await runner.query(`SELECT comment_text FROM comments`))[0]
          .comment_text,
      ).toBe("Preserved");
    } finally {
      await runner.query(`SET search_path TO public`);
      await runner.query(`DROP SCHEMA "${schema}" CASCADE`);
      await runner.release();
    }
    const triggerRunner = db.createQueryRunner();
    try {
      await new CommentVotes1789500000000().installTriggers(triggerRunner);
      await new ReviewVisibilityGroups1789400000000().installRevisionTrigger(
        triggerRunner,
      );
    } finally {
      await triggerRunner.release();
    }
    const ap = await db.getRepository(Ap).save({
      packageId: `review-${Date.now()}`,
      name: "Review groups",
      apIndex: { units: [{ id: "U", items: [{ id: "I" }] }] },
    });
    apId = ap.id;
    const row = await db.getRepository(ApAccessConfig).save({
      apId,
      accessModel: "CREDENTIALS_LIST" as any,
      featureConfig: {
        enableReview: true,
        enableCommenting: true,
        commentTargets: ["BOOKLET", "UNIT", "ITEM", "CODING"],
        commentVisibilityMode: "PRIVATE",
      },
    });
    configId = row.id;
    const jwt = app.get(JwtService);
    for (let i = 0; i < 5; i++) {
      const isCredential = i === 2 || i === 3;
      if (isCredential) {
        const credential = await db.getRepository(ApCredential).save({
          accessConfigId: configId,
          username: `review-${i}`,
          passwordHash: "unused",
          capabilities: ["review:participate"],
        });
        actors.push({
          id: credential.id,
          kind: "credential",
          token: jwt.sign({
            sub: credential.id,
            username: credential.username,
            type: "credential",
            apId,
          }),
        });
      } else {
        const user = await db
          .getRepository(User)
          .save({ username: `review-${i}-${Date.now()}`, isAppAdmin: i === 4 });
        await db.getRepository(ApUserRole).save({
          apId,
          userId: user.id,
          role: i === 4 ? ("AP_MANAGER" as any) : ("READ_ONLY" as any),
          capabilities:
            i === 4
              ? ["review:manage", "review:participate"]
              : ["review:participate"],
        });
        actors.push({
          id: user.id,
          kind: "user",
          token: jwt.sign({
            sub: user.id,
            username: user.username,
            type: "oidc",
            authType: "oidc",
          }),
        });
      }
    }
    manager = actors[4].token;
    config = (
      await request(server).get(configApi()).set(headers(manager)).expect(200)
    ).body;
  });
  afterAll(async () => {
    if (app) await app.close();
  });

  it("applies the review coding mode to all participants and preserves it for older clients", async () => {
    expect(config.reviewCodingMode).toBe("FULL");
    for (const invalid of ["compact", "ALL", true, null, 0]) {
      await request(server)
        .put(configApi())
        .set(headers(manager))
        .send({ ...config, reviewCodingMode: invalid })
        .expect(400);
    }
    await request(server)
      .put(configApi())
      .set(headers(actors[0].token))
      .send({ ...config, reviewCodingMode: "NONE" })
      .expect(403);
    for (const mode of ["COMPACT", "NONE", "FULL"]) {
      await saveConfig({ reviewCodingMode: mode });
      expect(config.reviewCodingMode).toBe(mode);
      await saveConfig({ reviewCodingMode: undefined });
      expect(config.reviewCodingMode).toBe(mode);
      const start = await request(server)
        .get(`/api/view/ap/${apId}`)
        .set(headers(actors[0].token))
        .expect(200);
      expect(start.body.featureConfig.reviewCodingMode).toBe(mode);
    }
  });

  it.each(["hideReviewMetadata", "hideReviewDeveloperNames"])(
    "persists %s with validation, manager grants and version checks",
    async (setting) => {
      expect(config[setting]).toBe(false);
      await saveConfig({ [setting]: true });
      expect(config[setting]).toBe(true);
      const saved = { ...config };
      for (const actor of actors.slice(0, 4)) {
        await request(server)
          .put(configApi())
          .set(headers(actor.token))
          .send({ ...config, [setting]: false })
          .expect(403);
      }
      const invalidValues =
        setting === "hideReviewMetadata" ? ["false", 1, null] : ["false", 1];
      for (const value of invalidValues) {
        await request(server)
          .put(configApi())
          .set(headers(manager))
          .send({ ...config, [setting]: value })
          .expect(400);
      }
      await saveConfig({ [setting]: undefined });
      expect(config[setting]).toBe(true);
      await request(server)
        .put(configApi())
        .set(headers(manager))
        .send({ ...saved, [setting]: false })
        .expect(409);
      expect(
        (await db.getRepository(ApAccessConfig).findOneByOrFail({ apId }))
          .featureConfig[setting],
      ).toBe(true);
      for (const actor of actors) {
        const start = await request(server)
          .get(`/api/view/ap/${apId}`)
          .set(headers(actor.token))
          .expect(200);
        expect(start.body.featureConfig[setting]).toBe(true);
      }
      await saveConfig({ [setting]: false });
      expect(config[setting]).toBe(false);
    },
  );

  it.each(["hideReviewMetadata", "hideReviewDeveloperNames"])(
    "protects %s from stale and unauthorized general access updates",
    async (setting) => {
      const isolatedAp = await db.getRepository(Ap).save({
        packageId: `review-access-${setting}-${Date.now()}`,
        name: "Review visibility ownership",
        apIndex: {},
      });
      const repository = db.getRepository(ApAccessConfig);
      await repository.save({
        apId: isolatedAp.id,
        accessModel: "PUBLIC" as any,
        featureConfig: { enableReview: true, showMetadata: true },
      });
      await db.getRepository(ApUserRole).save({
        apId: isolatedAp.id,
        userId: actors[0].id,
        role: "AP_MANAGER" as any,
        capabilities: [],
      });
      const accessUrl = `/api/ap/${isolatedAp.id}/access`;
      const reviewUrl = `/api/view/ap/${isolatedAp.id}/review/config`;
      const staleAccess = await request(server)
        .get(accessUrl)
        .set(headers(actors[0].token))
        .expect(200);
      const initial = await request(server)
        .get(reviewUrl)
        .set(headers(manager))
        .expect(200);
      const hidden = await request(server)
        .put(reviewUrl)
        .set(headers(manager))
        .send({ ...initial.body, [setting]: true })
        .expect(200);
      const saved = await repository.findOneByOrFail({ apId: isolatedAp.id });

      for (const token of [actors[0].token, manager]) {
        for (const incoming of [undefined, false, "false", null, [true]]) {
          const response = await request(server)
            .put(accessUrl)
            .set(headers(token))
            .send({
              accessModel: "PUBLIC",
              featureConfig: {
                ...staleAccess.body.featureConfig,
                ...(incoming !== undefined ? { [setting]: incoming } : {}),
                showMetadata: false,
              },
            })
            .expect(200);
          expect(response.body.featureConfig[setting]).toBe(true);
          expect(response.body.featureConfig.showMetadata).toBe(false);
        }
      }
      const current = await request(server)
        .get(reviewUrl)
        .set(headers(manager))
        .expect(200);
      expect(current.body).toEqual(hidden.body);
      const stored = await repository.findOneByOrFail({
        apId: isolatedAp.id,
      });
      expect(stored.reviewConfigVersion).toBe(saved.reviewConfigVersion);
      expect(stored.reviewRevision).toBe(saved.reviewRevision);
      await request(server)
        .put(reviewUrl)
        .set(headers(actors[0].token))
        .send({ ...hidden.body, [setting]: false })
        .expect(403);
      await request(server)
        .put(reviewUrl)
        .set(headers(manager))
        .send({ ...initial.body, [setting]: false })
        .expect(409);
      const restored = await request(server)
        .put(reviewUrl)
        .set(headers(manager))
        .send({ ...hidden.body, [setting]: false })
        .expect(200);
      expect(restored.body[setting]).toBe(false);
      expect(restored.body.configVersion).toBe(hidden.body.configVersion + 1);
    },
  );

  it("requires confirmation, preserves comments and rejects stale configuration", async () => {
    for (const actor of actors.slice(0, 4))
      await request(server)
        .post(api())
        .set(headers(actor.token))
        .send({ ...item, commentText: `private-${actor.kind}-${actor.id}` })
        .expect(201);
    for (const actor of actors.slice(0, 4)) {
      const snapshot = await request(server)
        .get(api())
        .query(item)
        .set(headers(actor.token))
        .expect(200);
      expect(snapshot.body.comments).toHaveLength(1);
    }
    const before = await db.getRepository(Comment).find({ where: { apId } });
    await request(server)
      .put(configApi())
      .set(headers(manager))
      .send({ ...config, visibilityMode: "SHARED" })
      .expect(400);
    const stale = { ...config };
    await saveConfig({
      visibilityMode: "SHARED",
      confirmExistingComments: true,
    });
    await request(server)
      .put(configApi())
      .set(headers(manager))
      .send(stale)
      .expect(409);
    for (const actor of actors.slice(0, 4))
      expect(
        (
          await request(server)
            .get(api())
            .query(item)
            .set(headers(actor.token))
            .expect(200)
        ).body.comments,
      ).toHaveLength(4);
    expect(await db.getRepository(Comment).find({ where: { apId } })).toEqual(
      before,
    );
    await saveConfig({ visibilityMode: "PRIVATE" });
  });

  it("creates AP-specific groups independently of grants", async () => {
    await saveConfig({
      visibilityMode: "GROUP",
      groups: [
        {
          name: "A",
          archived: false,
          members: [actors[0], actors[2]].map(({ id, kind }) => ({ id, kind })),
        },
        {
          name: "B",
          archived: false,
          members: [actors[1], actors[3]].map(({ id, kind }) => ({ id, kind })),
        },
      ],
    });
    for (const actor of actors.slice(0, 4)) {
      await request(server)
        .get(configApi())
        .set(headers(actor.token))
        .expect(403);
      await request(server)
        .put(configApi())
        .set(headers(actor.token))
        .send(config)
        .expect(403);
    }
  });

  it("cannot bypass sharing confirmation through general AP feature settings", async () => {
    const current = await request(server)
      .get(`/api/ap/${apId}/access`)
      .set(headers(manager))
      .expect(200);
    expect(current.body).not.toHaveProperty("reviewRevision");
    expect(current.body).not.toHaveProperty("reviewGroups");
    const result = await request(server)
      .put(`/api/ap/${apId}/access`)
      .set(headers(manager))
      .send({
        accessModel: "CREDENTIALS_LIST",
        allowRegistered: false,
        validFrom: new Date().toISOString(),
        validUntil: new Date(Date.now() + 86400000).toISOString(),
        featureConfig: {
          ...current.body.featureConfig,
          commentVisibilityMode: "SHARED",
          enableReview: false,
          ungroupedVisibilityMode: "SHARED",
        },
      })
      .expect(200);
    expect(result.body.featureConfig).toMatchObject({
      commentVisibilityMode: "GROUP",
      enableReview: true,
      ungroupedVisibilityMode: "PRIVATE",
    });
    const memberList = await request(server)
      .get(`/api/view/ap/${apId}/review/members`)
      .set(headers(manager))
      .expect(200);
    expect(memberList.body).toHaveLength(5);
    expect(JSON.stringify(memberList.body)).not.toContain("passwordHash");
    const concurrent = await Promise.all(
      [1, 2].map(() =>
        request(server).put(configApi()).set(headers(manager)).send(config),
      ),
    );
    expect(concurrent.map((response) => response.status).sort()).toEqual([
      200, 409,
    ]);
    config = concurrent.find((response) => response.status === 200)!.body;
  });

  for (const target of [
    item,
    { targetType: "UNIT", unitId: "U" },
    { targetType: "BOOKLET", bookletId: "B" },
    { targetType: "CODING", unitId: "U", itemId: "I" },
  ]) {
    it(`isolates ${target.targetType} contents, mutations, replies, counts and revisions for users and credentials`, async () => {
      const root = (
        await request(server)
          .post(api())
          .set(headers(actors[0].token))
          .send({ ...target, commentText: `A-${target.targetType}` })
          .expect(201)
      ).body;
      expect(root.groupId).toBe(config.groups[0].id);
      const aSnapshot = await request(server)
        .get(api())
        .query(target)
        .set(headers(actors[2].token))
        .expect(200);
      expect(
        aSnapshot.body.comments.some((entry: any) => entry.id === root.id),
      ).toBe(true);
      const counts = await request(server)
        .get(`${api()}/counts`)
        .set(headers(actors[0].token))
        .expect(200);
      const foreign = (
        await request(server)
          .post(api())
          .set(headers(actors[1].token))
          .send({ ...target, commentText: `B-secret-${target.targetType}` })
          .expect(201)
      ).body;
      await request(server)
        .get(api())
        .query(target)
        .set(headers(actors[2].token))
        .set("If-None-Match", aSnapshot.headers.etag)
        .expect(304);
      expect(
        (
          await request(server)
            .get(`${api()}/counts`)
            .set(headers(actors[0].token))
            .expect(200)
        ).body,
      ).toEqual(counts.body);
      for (const actor of [actors[0], actors[2]]) {
        const snapshot = await request(server)
          .get(api())
          .query(target)
          .set(headers(actor.token))
          .expect(200);
        expect(JSON.stringify(snapshot.body)).not.toContain(foreign.id);
        expect(JSON.stringify(snapshot.body)).not.toContain("B-secret");
        expect(JSON.stringify(snapshot.body)).not.toContain(
          config.groups[1].id,
        );
        await request(server)
          .post(api())
          .set(headers(actor.token))
          .send({
            ...target,
            parentCommentId: foreign.id,
            commentText: "hidden",
          })
          .expect(404);
        await request(server)
          .patch(`${api()}/${foreign.id}`)
          .set(headers(actor.token))
          .send({ commentText: "hidden", version: 1 })
          .expect(404);
        await request(server)
          .delete(`${api()}/${foreign.id}?version=1`)
          .set(headers(actor.token))
          .expect(404);
      }
      const reply = (
        await request(server)
          .post(api())
          .set(headers(actors[2].token))
          .send({ ...target, parentCommentId: root.id, commentText: "A reply" })
          .expect(201)
      ).body;
      expect(reply.groupId).toBe(root.groupId);
      await request(server)
        .post(api())
        .set(headers(manager))
        .send({
          ...target,
          parentCommentId: root.id,
          groupId: foreign.groupId,
          commentText: "wrong scope",
        })
        .expect(400);
      await request(server)
        .patch(`${api()}/${root.id}`)
        .set(headers(actors[2].token))
        .send({ commentText: "foreign edit", version: 1 })
        .expect(403);
      await request(server)
        .patch(`${api()}/${root.id}`)
        .set(headers(actors[0].token))
        .send({ commentText: "A changed", version: 1 })
        .expect(200);
      await request(server)
        .patch(`${api()}/${root.id}`)
        .set(headers(actors[0].token))
        .send({ commentText: "stale", version: 1 })
        .expect(409);
      await request(server)
        .delete(`${api()}/${reply.id}?version=1`)
        .set(headers(actors[2].token))
        .expect(200);
      expect(
        (
          await request(server)
            .get(api())
            .query(target)
            .set(headers(manager))
            .expect(200)
        ).body.comments.some((entry: any) => entry.id === foreign.id),
      ).toBe(true);
    });
  }

  it.each([true, false])(
    "limits SHARED overview and downloads to own comments and groups with Review activation %s",
    async (enableReview) => {
      const groupPeer = `group peer ${enableReview}`;
      await request(server)
        .post(api())
        .set(headers(actors[2].token))
        .send({ ...item, commentText: groupPeer })
        .expect(201);
      try {
        await saveConfig({
          visibilityMode: "SHARED",
          enableReview,
          confirmExistingComments: true,
        });
        const texts = ["own user", "foreign user", "own credential"].map(
          (text) => `${text} ${enableReview}`,
        );
        for (let i = 0; i < texts.length; i++) {
          await request(server)
            .post(api())
            .set(headers(actors[i].token))
            .send({ ...item, commentText: texts[i] })
            .expect(201);
        }
        for (const index of [0, 2]) {
          const actor = actors[index];
          const other = texts[index === 0 ? 2 : 0];
          const access = await request(server)
            .get(`/api/view/ap/${apId}/capabilities`)
            .set(headers(actor.token))
            .expect(200);
          expect(access.body).toMatchObject({
            canReadReviewComments: true,
            canReview: enableReview,
          });
          const overview = await request(server)
            .get(`${api()}/visible`)
            .set(headers(actor.token))
            .expect(200);
          const visible = JSON.stringify(overview.body);
          const xlsx = await readExport(
            actor.token,
            `${api()}/export/visible.xlsx`,
          );
          for (const output of [visible, xlsx]) {
            expect(output).toContain(texts[index]);
            expect(output).toContain(groupPeer);
            expect(output).toContain("A changed");
            expect(output).not.toContain("B-secret");
            expect(output).not.toContain(config.groups[1].id);
            expect(output).not.toContain(texts[1]);
            expect(output).not.toContain(other);
          }
          const personal = await readExport(
            actor.token,
            `${api()}/export/mine.xlsx`,
          );
          const csv = await request(server)
            .get(`${api()}/export/mine.csv`)
            .set(headers(actor.token))
            .expect(200);
          for (const output of [personal, csv.text]) {
            expect(output).toContain(texts[index]);
            expect(output).not.toContain(texts[1]);
            expect(output).not.toContain(other);
            expect(output).not.toContain("B-secret");
          }
          const filtered = await readExport(
            actor.token,
            `${api()}/export/visible.xlsx`,
            { groupId: config.groups[1].id },
          );
          expect(filtered).not.toContain("B-secret");
          expect(filtered).not.toContain(config.groups[1].id);
          await request(server)
            .get(`${api()}/export/all.xlsx`)
            .set(headers(actor.token))
            .expect(403);
          const thread = await request(server)
            .get(api())
            .query(item)
            .set(headers(actor.token))
            .expect(200);
          expect(JSON.stringify(thread.body)).toContain("B-secret");
        }
        const managerExport = await readExport(
          manager,
          `${api()}/export/all.xlsx`,
        );
        expect(managerExport).toContain("B-secret");
        expect(managerExport).toContain(texts[1]);
      } finally {
        await saveConfig({ visibilityMode: "GROUP", enableReview: true });
      }
    },
  );

  it("filters visible exports and old own endpoints after membership changes", async () => {
    await request(server)
      .post(api())
      .set(headers(actors[2].token))
      .send({ ...item, commentText: "A credential comment" })
      .expect(201);
    for (const actor of [actors[0], actors[2]]) {
      const participant = await readExport(
        actor.token,
        `${api()}/export/visible.xlsx`,
      );
      expect(participant).toContain(config.groups[0].id);
      expect(participant).toContain("A changed");
      expect(participant).toContain("A credential comment");
      expect(participant).not.toContain(config.groups[1].id);
      expect(participant).not.toContain("B-secret");
      const personal = await readExport(
        actor.token,
        `${api()}/export/mine.xlsx`,
      );
      const ownText =
        actor.kind === "user" ? "A changed" : "A credential comment";
      const peerText =
        actor.kind === "user" ? "A credential comment" : "A changed";
      expect(personal).toContain(ownText);
      expect(personal).not.toContain(peerText);
      expect(personal).not.toContain("B-secret");
      const csv = await request(server)
        .get(`${api()}/export/mine.csv`)
        .set(headers(actor.token))
        .expect("Content-Type", /text\/csv/)
        .expect("Content-Disposition", /attachment;/)
        .expect(200);
      expect(csv.text).toContain(ownText);
      expect(csv.text).not.toContain(peerText);
      expect(csv.text).not.toContain("B-secret");
      for (const scope of ["visible", "mine"]) {
        const foreign = await readExport(
          actor.token,
          `${api()}/export/${scope}.xlsx`,
          { groupId: config.groups[1].id },
        );
        expect(foreign).not.toContain("B-secret");
        expect(foreign).not.toContain(config.groups[1].id);
      }
      await request(server)
        .get(`${api()}/export/all.xlsx`)
        .set(headers(actor.token))
        .expect(403);
    }
    const all = await readExport(manager, `${api()}/export/all.xlsx`);
    expect(all).toContain(config.groups[0].id);
    expect(all).toContain(config.groups[1].id);
    expect(all).toContain("B-secret");
    const before = await db.getRepository(Comment).find({ where: { apId } });
    await saveConfig({
      groups: config.groups.map((group: any, index: number) => ({
        ...group,
        members:
          index === 0 ? [] : [...group.members, ...config.groups[0].members],
      })),
    });
    for (const actor of [actors[0], actors[2]]) {
      const own = (
        await request(server)
          .get(`/api/ap/${apId}/comments/mine`)
          .set(headers(actor.token))
          .expect(200)
      ).body;
      expect(
        own.every(
          (comment: any) =>
            !comment.groupId || comment.groupId === config.groups[1].id,
        ),
      ).toBe(true);
      for (const old of before.filter(
        (comment) => comment.groupId === config.groups[0].id,
      ))
        await request(server)
          .patch(`${api()}/${old.id}`)
          .set(headers(actor.token))
          .send({ commentText: "old", version: old.version })
          .expect(404);
      expect(
        await readExport(actor.token, `${api()}/export/mine.xlsx`),
      ).not.toContain(config.groups[0].id);
    }
    expect(await db.getRepository(Comment).find({ where: { apId } })).toEqual(
      before,
    );
    const runner = db.createQueryRunner();
    try {
      await expect(
        new ReviewVisibilityGroups1789400000000().down(runner),
      ).rejects.toThrow("rollback would lose visibility boundaries");
    } finally {
      await runner.release();
    }
  });

  it("requires an explicit manager group and handles multiple memberships and archive", async () => {
    await request(server)
      .post(api())
      .set(headers(manager))
      .send({ ...item, commentText: "ambiguous" })
      .expect(400);
    await saveConfig({
      groups: config.groups.map((group: any) => ({
        ...group,
        members: [...group.members, { kind: actors[0].kind, id: actors[0].id }],
      })),
    });
    await request(server)
      .post(api())
      .set(headers(actors[0].token))
      .send({ ...item, commentText: "ambiguous" })
      .expect(400);
    await request(server)
      .post(api())
      .set(headers(actors[0].token))
      .send({ ...item, groupId: config.groups[0].id, commentText: "selected" })
      .expect(201);
    await saveConfig({
      groups: config.groups.map((group: any, index: number) => ({
        ...group,
        archived: index === 0,
      })),
    });
    await request(server)
      .post(api())
      .set(headers(actors[0].token))
      .send({ ...item, groupId: config.groups[0].id, commentText: "archived" })
      .expect(400);
    const visible = (
      await request(server)
        .get(api())
        .query(item)
        .set(headers(actors[0].token))
        .expect(200)
    ).body;
    expect(
      visible.comments.every(
        (comment: any) => comment.groupId !== config.groups[0].id,
      ),
    ).toBe(true);
    expect(visible.groups).toHaveLength(1);
  });

  it("retains item comments when the booklet review is disabled and persists revisions", async () => {
    expect(
      Number(
        (
          await db
            .getRepository(ApAccessConfig)
            .findOneByOrFail({ id: configId })
        ).reviewRevision,
      ),
    ).toBeGreaterThan(10);
    await saveConfig({ enableReview: false });
    for (const actor of actors.slice(0, 4)) {
      await request(server)
        .get(api())
        .query(item)
        .set(headers(actor.token))
        .expect(200);
      await request(server)
        .get(`${api()}/visible`)
        .set(headers(actor.token))
        .expect(200);
      await request(server)
        .get(`${api()}/export/mine.csv`)
        .set(headers(actor.token))
        .expect(200);
    }
    await request(server)
      .get(`/api/view/ap/${apId}/review`)
      .set(headers(actors[0].token))
      .expect(403);
    await request(server)
      .get(api())
      .query(item)
      .set(headers(manager))
      .expect(200);
    await request(server)
      .get(`/api/view/ap/${apId}/review`)
      .set(headers(manager))
      .expect(200);
  });
  it("supports concurrent votes, stable identities, ETags and mode boundaries", async () => {
    await saveConfig({
      enableReview: true,
      visibilityMode: "SHARED",
      confirmExistingComments: true,
    });
    const owner = actors[0],
      voter = actors[1],
      credential = actors[2];
    const created = await request(server)
      .post(api())
      .set(headers(owner.token))
      .send({ ...item, commentText: "Vote target" })
      .expect(201);
    const id = created.body.id;
    const voteApi = `${api()}/${id}/vote`;
    const thread = (token: string) =>
      request(server).get(api()).query(item).set(headers(token));
    const before = await thread(voter.token).expect(200);
    await request(server)
      .put(voteApi)
      .set(headers(owner.token))
      .send({ value: "UP" })
      .expect(403);
    await request(server)
      .put(voteApi)
      .set(headers(voter.token))
      .send({ value: "INVALID" })
      .expect(400);
    await request(server)
      .put(`${api()}/10000000-0000-4000-8000-000000000001/vote`)
      .set(headers(voter.token))
      .send({ value: "UP" })
      .expect(404);
    const otherAp = await db
      .getRepository(Ap)
      .save({ packageId: `vote-other-${Date.now()}`, name: "Other" });
    const foreign = await db.getRepository(Comment).save({
      apId: otherAp.id,
      targetType: "ITEM" as any,
      targetId: "I",
      commentText: "Other AP",
    });
    await request(server)
      .put(`${api()}/${foreign.id}/vote`)
      .set(headers(voter.token))
      .send({ value: "UP" })
      .expect(404);
    const revisions = async () =>
      (
        await db.query(
          `SELECT review_revision FROM acp_access_configs WHERE acp_id = $1`,
          [apId],
        )
      )[0].review_revision;
    const revisionBefore = await revisions();
    await Promise.all(
      Array.from({ length: 8 }, () =>
        request(server)
          .put(voteApi)
          .set(headers(voter.token))
          .send({ value: "UP" })
          .expect(200),
      ),
    );
    expect(Number(await revisions()) - Number(revisionBefore)).toBe(1);
    await request(server)
      .put(voteApi)
      .set(headers(credential.token))
      .send({ value: "DOWN" })
      .expect(200);
    const after = await thread(voter.token)
      .set("If-None-Match", before.headers.etag)
      .expect(200);
    expect(after.body.comments.find((c: any) => c.id === id)).toMatchObject({
      upvotes: 1,
      downvotes: 1,
      myVote: "UP",
      canVote: true,
    });
    await thread(voter.token)
      .set("If-None-Match", after.headers.etag)
      .expect(304);
    expect(
      (await thread(owner.token)).body.comments.find((c: any) => c.id === id),
    ).toMatchObject({ canVote: false, upvotes: 1 });
    await request(server)
      .put(voteApi)
      .set(headers(voter.token))
      .send({ value: "DOWN" })
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({
          upvotes: 0,
          downvotes: 2,
          myVote: "DOWN",
        }),
      );
    await request(server).delete(voteApi).set(headers(voter.token)).expect(200);
    const removedRevision = await revisions();
    await request(server).delete(voteApi).set(headers(voter.token)).expect(200);
    expect(await revisions()).toBe(removedRevision);
    expect(
      (await thread(credential.token)).body.comments.find(
        (c: any) => c.id === id,
      ),
    ).toMatchObject({ upvotes: 0, downvotes: 1, myVote: "DOWN" });
    await db
      .getRepository(ApCredential)
      .update(credential.id, { username: "renamed-voter" });
    expect(
      (await thread(credential.token)).body.comments.find(
        (c: any) => c.id === id,
      ).myVote,
    ).toBe("DOWN");
    await db
      .getRepository(ApUserRole)
      .update({ apId, userId: voter.id }, { capabilities: ["review:manage"] });
    await request(server)
      .put(voteApi)
      .set(headers(voter.token))
      .send({ value: "UP" })
      .expect(403);
    expect(
      (await thread(voter.token)).body.comments.find((c: any) => c.id === id)
        .canVote,
    ).toBe(false);
    await db
      .getRepository(ApUserRole)
      .update(
        { apId, userId: voter.id },
        { capabilities: ["review:participate"] },
      );
    await saveConfig({ visibilityMode: "PRIVATE" });
    await request(server)
      .put(voteApi)
      .set(headers(voter.token))
      .send({ value: "UP" })
      .expect(404);
    expect(
      (await thread(voter.token)).body.comments.some((c: any) => c.id === id),
    ).toBe(false);
    expect(
      (await thread(owner.token)).body.comments.find((c: any) => c.id === id),
    ).toMatchObject({ upvotes: 0, downvotes: 0, myVote: null, canVote: false });
    await saveConfig({
      visibilityMode: "SHARED",
      confirmExistingComments: true,
    });
    await saveConfig({ visibilityMode: "GROUP" });
    await request(server)
      .put(voteApi)
      .set(headers(voter.token))
      .send({ value: "UP" })
      .expect(403);
    await request(server)
      .delete(voteApi)
      .set(headers(credential.token))
      .expect(403);
    expect(
      (await thread(credential.token)).body.comments.find(
        (c: any) => c.id === id,
      ),
    ).toMatchObject({ downvotes: 0, myVote: null, canVote: false });
    await saveConfig({
      visibilityMode: "SHARED",
      confirmExistingComments: true,
      enableReview: false,
    });
    await request(server)
      .put(voteApi)
      .set(headers(manager))
      .send({ value: "UP" })
      .expect(403);
    await saveConfig({ enableReview: true });
    expect(
      (await thread(credential.token)).body.comments.find(
        (c: any) => c.id === id,
      ).downvotes,
    ).toBe(1);
    await request(server)
      .delete(`${api()}/${id}`)
      .query({ version: 1 })
      .set(headers(owner.token))
      .expect(200);
    expect(
      await db.query(`SELECT * FROM comment_votes WHERE comment_id = $1`, [id]),
    ).toHaveLength(0);
    await request(server)
      .put(voteApi)
      .set(headers(voter.token))
      .send({ value: "UP" })
      .expect(404);
  });

  it.each([
    { targetType: "ITEM", unitId: "U", itemId: "I" },
    { targetType: "CODING", unitId: "U", itemId: "I" },
    { targetType: "UNIT", unitId: "U" },
    { targetType: "BOOKLET", bookletId: "B" },
  ])(
    "applies voting to $targetType roots and replies with target feature checks",
    async (target) => {
      await saveConfig({
        enableReview: true,
        visibilityMode: "SHARED",
        confirmExistingComments: true,
      });
      const root = (
        await request(server)
          .post(api())
          .set(headers(actors[0].token))
          .send({ ...target, commentText: "Root" })
          .expect(201)
      ).body;
      const reply = (
        await request(server)
          .post(api())
          .set(headers(actors[0].token))
          .send({ ...target, parentCommentId: root.id, commentText: "Reply" })
          .expect(201)
      ).body;
      for (const comment of [root, reply]) {
        await Promise.all(
          [actors[1], actors[2]].map((actor) =>
            request(server)
              .put(`${api()}/${comment.id}/vote`)
              .set(headers(actor.token))
              .send({ value: "UP" })
              .expect(200),
          ),
        );
      }
      const snapshot = (
        await request(server)
          .get(api())
          .query(target)
          .set(headers(actors[1].token))
          .expect(200)
      ).body;
      for (const comment of [root, reply]) {
        expect(
          snapshot.comments.find((c: any) => c.id === comment.id),
        ).toMatchObject({
          upvotes: 2,
          downvotes: 0,
          myVote: "UP",
          canVote: true,
        });
      }
      const overview = (
        await request(server)
          .get(`${api()}/visible`)
          .set(headers(actors[1].token))
          .expect(200)
      ).body;
      expect(
        overview.some((c: any) => c.id === root.id || c.id === reply.id),
      ).toBe(false);
      const ownerOverview = (
        await request(server)
          .get(`${api()}/visible`)
          .set(headers(actors[0].token))
          .expect(200)
      ).body;
      expect(ownerOverview.find((c: any) => c.id === root.id)).toMatchObject({
        upvotes: 2,
        myVote: null,
        canVote: false,
      });
      await request(server)
        .patch(`${api()}/${root.id}`)
        .set(headers(actors[0].token))
        .send({ commentText: "Edited root", version: 1 })
        .expect(200)
        .expect(({ body }) =>
          expect(body).toMatchObject({ upvotes: 2, canVote: false }),
        );
      await request(server)
        .patch(`${api()}/${root.id}`)
        .set(headers(actors[0].token))
        .send({ commentText: "Stale edit", version: 1 })
        .expect(409)
        .expect(({ body }) =>
          expect(body.current).toMatchObject({ upvotes: 2, canVote: false }),
        );
      const row = await db
        .getRepository(ApAccessConfig)
        .findOneByOrFail({ apId });
      await db.getRepository(ApAccessConfig).update(
        { apId },
        {
          featureConfig: {
            ...row.featureConfig,
            commentTargets: ["ITEM", "UNIT", "BOOKLET", "CODING"].filter(
              (t) => t !== target.targetType,
            ),
          },
        },
      );
      await request(server)
        .put(`${api()}/${root.id}/vote`)
        .set(headers(manager))
        .send({ value: "UP" })
        .expect(403);
      await db.getRepository(ApAccessConfig).save(row);
    },
  );

  describe("Review comment catalog with real files", () => {
    let directory: string;
    let catalog: FileCatalogCache;
    let parserSpy: jest.SpyInstance;
    let invalidateFileCachesSpy: jest.SpyInstance;
    const itemFiles = {
      "U.vomd": JSON.stringify({
        profiles: [],
        items: [{ id: "I", variableId: "I", profiles: [] }],
      }),
      "U.vocs": JSON.stringify({
        variableCodings: [
          { id: "I", label: "Item I", sourceType: "BASE", codes: [] },
        ],
      }),
    };

    beforeEach(async () => {
      directory = await mkdtemp(join(tmpdir(), "review-coding-"));
      catalog = new FileCatalogCache(db.getRepository(ApFile));
      const parser = realItemParser(db, catalog);
      const parserProvider = app.get(UnitParserService);
      parserSpy = jest
        .spyOn(parserProvider, "getItemListFromFiles")
        .mockImplementation(parser.getItemListFromFiles.bind(parser));
      invalidateFileCachesSpy = jest
        .spyOn(parserProvider, "invalidateFileCaches")
        .mockImplementation(parser.invalidateFileCaches.bind(parser));
    });

    afterEach(async () => {
      parserSpy.mockRestore();
      invalidateFileCachesSpy.mockRestore();
      await rm(directory, { recursive: true, force: true });
    });

    async function createCodingFixture({
      withMissingStudioFile = false,
      missingFile,
      indexedItemId = "I",
    }: {
      withMissingStudioFile?: boolean;
      missingFile?: keyof typeof itemFiles;
      indexedItemId?: string;
    } = {}) {
      const ap = await db.getRepository(Ap).save({
        packageId: `review-coding-catalog-${Date.now()}`,
        name: "Coding comments",
        apIndex: {
          units: [
            {
              id: "U",
              items: [{ id: indexedItemId }],
              dependencies: [{ id: "U.vocs", type: "CODING_SCHEME" }],
            },
          ],
        },
      });
      await db.getRepository(ApAccessConfig).save({
        apId: ap.id,
        accessModel: AccessModel.REGISTERED,
        featureConfig: {
          enableReview: true,
          enableCommenting: true,
          showStudioItemComments: withMissingStudioFile,
          commentTargets: [CommentTargetType.CODING],
        },
      });
      const reviewer = actors[0];
      await db.getRepository(ApUserRole).save({
        apId: ap.id,
        userId: reviewer.id,
        role: ApRole.READ_ONLY,
        capabilities: ["review:participate"],
      });
      const files = {
        "U.xml":
          "<Unit><Id>U</Id><Reference>U.vomd</Reference><CodingSchemeRef>U.vocs</CodingSchemeRef>" +
          (withMissingStudioFile
            ? "<UnitCommentsRef>U.vouc</UnitCommentsRef>"
            : "") +
          "</Unit>",
        ...itemFiles,
      };
      for (const [originalName, content] of Object.entries(files)) {
        if (originalName === missingFile) continue;
        const filePath = join(directory, originalName);
        await writeFile(filePath, content);
        await db.getRepository(ApFile).save({
          apId: ap.id,
          originalName,
          filePath,
          fileSize: Buffer.byteLength(content),
        });
      }
      const target = { ...item, targetType: CommentTargetType.CODING };
      const comment = await db.getRepository(Comment).save({
        ...target,
        apId: ap.id,
        userId: reviewer.id,
        targetId: "U_I",
        commentText: "Existing coding comment",
      });
      return {
        apId: ap.id,
        reviewer,
        target,
        comment,
        threadPath: `/api/ap/${ap.id}/review/comments`,
      };
    }

    it("reads and creates coding comments for indexed items without a VOMD file", async () => {
      const { apId, reviewer, target, comment, threadPath } =
        await createCodingFixture({ missingFile: "U.vomd" });
      const unit = await request(server)
        .get(`/api/view/ap/${apId}/units/U`)
        .set(headers(reviewer.token))
        .expect(200);
      expect(unit.body.items).toEqual([{ id: "I" }]);
      expect(unit.body.navigationItems).toEqual([{ id: "I" }]);
      expect(unit.body.dependencies).toContainEqual(
        expect.objectContaining({
          originalName: "U.vocs",
          type: "CODING_SCHEME",
        }),
      );

      const snapshot = await request(server)
        .get(`${threadPath}/counts`)
        .set(headers(reviewer.token))
        .expect(200);
      expect(snapshot.body.codingUnitIds).toEqual(["U"]);
      expect(snapshot.body.counts).toEqual([
        { unitId: "U", itemId: "I", count: 0, codingCount: 1 },
      ]);

      const created = await request(server)
        .post(threadPath)
        .set(headers(reviewer.token))
        .send({ ...target, commentText: "New coding comment" })
        .expect(201);
      const thread = await request(server)
        .get(threadPath)
        .query(target)
        .set(headers(reviewer.token))
        .expect(200);
      expect(thread.body.comments).toHaveLength(2);
      expect(thread.body.comments).toContainEqual(
        expect.objectContaining({ id: comment.id }),
      );
      expect(thread.body.comments).toContainEqual(
        expect.objectContaining({ id: created.body.id }),
      );
    });

    it("checks coding comment availability for one unit without loading the AP comment catalog", async () => {
      const { reviewer, apId, threadPath, comment } =
        await createCodingFixture();
      const headersForReviewer = headers(reviewer.token);
      const endpoint = `${threadPath}/availability`;
      await request(server).get(endpoint).set(headersForReviewer).expect(400);
      const available = await request(server)
        .get(endpoint)
        .query({ unitId: "U" })
        .set(headersForReviewer)
        .expect(200);
      expect(available.body).toEqual({ codingCommentsAvailable: true });
      const unavailable = await request(server)
        .get(endpoint)
        .query({ unitId: "OTHER" })
        .set(headersForReviewer)
        .expect(200);
      expect(unavailable.body).toEqual({ codingCommentsAvailable: false });
      expect(parserSpy).not.toHaveBeenCalled();

      await db.getRepository(Comment).delete(comment.id);
      const schemePath = join(directory, "U.vocs");
      const hiddenPath = join(directory, "hidden.vocs");
      await rename(schemePath, hiddenPath);
      try {
        const missing = await request(server)
          .get(endpoint)
          .query({ unitId: "U" })
          .set(headersForReviewer)
          .expect(200);
        expect(missing.body).toEqual({ codingCommentsAvailable: false });
      } finally {
        await rename(hiddenPath, schemePath);
      }
      const restored = await request(server)
        .get(endpoint)
        .query({ unitId: "U" })
        .set(headersForReviewer)
        .expect(200);
      expect(restored.body).toEqual({ codingCommentsAvailable: true });

      const configRepository = db.getRepository(ApAccessConfig);
      const access = await configRepository.findOneByOrFail({ apId });
      access.featureConfig = {
        ...access.featureConfig,
        commentTargets: [CommentTargetType.ITEM],
      };
      await configRepository.save(access);
      const itemOnly = await request(server)
        .get(endpoint)
        .query({ unitId: "U" })
        .set(headersForReviewer)
        .expect(200);
      expect(itemOnly.body).toEqual({ codingCommentsAvailable: false });
      expect(parserSpy).not.toHaveBeenCalled();
    });

    it("keeps existing alternate-XML threads and counts after adding the preferred Unit XML", async () => {
      const { reviewer, apId, threadPath, target, comment } =
        await createCodingFixture();
      const files = db.getRepository(ApFile);
      const preferred = await files.findOneByOrFail({
        apId,
        originalName: "U.xml",
      });
      await files.delete(preferred.id);
      const alternateFiles = {
        "Archived.xml":
          "<Unit><Id>U</Id><Reference>archive.vomd</Reference><CodingSchemeRef>U.vocs</CodingSchemeRef></Unit>",
        "archive.vomd": JSON.stringify({
          items: [
            { id: "I", variableId: "OTHER" },
            { id: "ARCHIVE", variableId: "ARCHIVE" },
          ],
        }),
      };
      for (const [originalName, content] of Object.entries(alternateFiles)) {
        const filePath = join(directory, originalName);
        await writeFile(filePath, content);
        await files.save({
          apId,
          originalName,
          filePath,
          fileSize: Buffer.byteLength(content),
        });
      }
      const archiveTarget = { ...target, itemId: "ARCHIVE" };
      const auth = headers(reviewer.token);
      const created = await request(server)
        .post(threadPath)
        .set(auth)
        .send({ ...archiveTarget, commentText: "Existing archived comment" })
        .expect(201);
      const accessRepository = db.getRepository(ApAccessConfig);
      const access = await accessRepository.findOneByOrFail({ apId });
      await accessRepository.save({
        ...access,
        featureConfig: {
          ...access.featureConfig,
          commentTargets: [CommentTargetType.ITEM, CommentTargetType.CODING],
          commentVisibilityMode: "PRIVATE",
        },
      });
      const legacyItemComment = await db.getRepository(Comment).save({
        apId,
        userId: reviewer.id,
        targetType: CommentTargetType.ITEM,
        targetId: "U_ARCHIVE",
        commentText: "Legacy archived comment",
      });
      const preferredXml =
        "<Unit><Id>U</Id><Reference>U.vomd</Reference></Unit>";
      await writeFile(preferred.filePath, preferredXml);
      await files.save({
        apId,
        originalName: preferred.originalName,
        filePath: preferred.filePath,
        fileSize: Buffer.byteLength(preferredXml),
      });
      app.get(FileCatalogCache).invalidate(apId);
      app.get(UnitParserService).invalidateFileCaches(apId);

      const unit = await request(server)
        .get(`/api/view/ap/${apId}/units/U`)
        .set(auth)
        .expect(200);
      expect(unit.body.navigationItems).toEqual([{ id: "I", variableId: "I" }]);
      const availability = await request(server)
        .get(`${threadPath}/availability`)
        .query({ unitId: "U" })
        .set(auth)
        .expect(200);
      expect(availability.body).toEqual({
        codingCommentsAvailable: false,
        additionalItems: [
          { id: "ARCHIVE", label: "ARCHIVE", targetTypes: ["CODING", "ITEM"] },
          { id: "I", label: "I", targetTypes: ["CODING"] },
        ],
      });
      await db.getRepository(ApUserRole).save({
        apId,
        userId: actors[1].id,
        role: ApRole.READ_ONLY,
        capabilities: ["review:participate"],
      });
      const other = await request(server)
        .get(`${threadPath}/availability`)
        .query({ unitId: "U" })
        .set(headers(actors[1].token))
        .expect(200);
      expect(other.body).toEqual({ codingCommentsAvailable: false });
      const thread = await request(server)
        .get(threadPath)
        .query(archiveTarget)
        .set(auth)
        .expect(200);
      expect(thread.body.comments).toEqual([
        expect.objectContaining({ id: created.body.id }),
      ]);
      await request(server)
        .get(threadPath)
        .query({ ...archiveTarget, targetType: CommentTargetType.ITEM })
        .set(auth)
        .expect(200)
        .expect(({ body }) => {
          expect(body.comments).toEqual([
            expect.objectContaining({ id: legacyItemComment.id }),
          ]);
        });
      await request(server)
        .get(threadPath)
        .query(target)
        .set(auth)
        .expect(200)
        .expect(({ body }) => {
          expect(body.comments).toEqual([
            expect.objectContaining({ id: comment.id }),
          ]);
        });
      const counts = await request(server)
        .get(`${threadPath}/counts`)
        .set(auth)
        .expect(200);
      expect(counts.body.counts).toContainEqual({
        unitId: "U",
        itemId: "ARCHIVE",
        count: 1,
        codingCount: 1,
      });
    });

    it("keeps a stored archive ID separate from a new index alias after upload sync", async () => {
      const { reviewer, apId, threadPath, target, comment } =
        await createCodingFixture({ indexedItemId: "SENTINEL" });
      await db.getRepository(Comment).delete(comment.id);
      const files = db.getRepository(ApFile);
      const preferred = await files.findOneByOrFail({
        apId,
        originalName: "U.xml",
      });
      await files.delete(preferred.id);
      const alternate = {
        "Archived.xml":
          "<Unit><Id>U</Id><Reference>archive.vomd</Reference><CodingSchemeRef>U.vocs</CodingSchemeRef></Unit>",
        "archive.vomd": JSON.stringify({
          items: [
            {
              id: "U_I",
              variableId: "ARCHIVE_ONLY",
              useUnitAliasAsPrefix: false,
            },
          ],
        }),
      };
      for (const [originalName, content] of Object.entries(alternate)) {
        const filePath = join(directory, originalName);
        await writeFile(filePath, content);
        await files.save({
          apId,
          originalName,
          filePath,
          fileSize: Buffer.byteLength(content),
        });
      }
      const historicalTarget = { ...target, itemId: "U_I" };
      const auth = headers(reviewer.token);
      const old = await request(server)
        .post(threadPath)
        .set(auth)
        .send({
          ...historicalTarget,
          commentText: "Archive item before preferred XML",
        })
        .expect(201);
      expect(old.body.itemId).toBe("U_I");
      await files.save({
        apId,
        originalName: preferred.originalName,
        filePath: preferred.filePath,
        fileSize: preferred.fileSize,
      });
      const stillPresent = await request(server)
        .get(threadPath)
        .query(historicalTarget)
        .set(auth)
        .expect(200);
      expect(
        stillPresent.body.comments.map(({ id }: { id: string }) => id),
      ).toEqual([old.body.id]);

      const sync = await realItemParser(db, catalog).syncIndexFromFiles(apId);
      expect(sync.itemsAdded).toBeGreaterThan(0);
      const recent = await request(server)
        .post(threadPath)
        .set(auth)
        .send({ ...target, commentText: "Current item after syncing" })
        .expect(201);
      const after = await request(server)
        .get(threadPath)
        .query(historicalTarget)
        .set(auth)
        .expect(200);
      const counts = await request(server)
        .get(`${threadPath}/counts`)
        .set(auth)
        .expect(200);
      expect(
        await db.getRepository(Comment).existsBy({ id: old.body.id }),
      ).toBe(true);
      expect({
        id: after.body.target.itemId,
        comments: after.body.comments.map(({ id }: { id: string }) =>
          id === recent.body.id
            ? "CURRENT"
            : id === old.body.id
              ? "ARCHIVE"
              : id,
        ),
        counts: counts.body.counts
          .filter(({ codingCount }: { codingCount: number }) => codingCount)
          .map(
            ({
              itemId,
              codingCount,
            }: {
              itemId: string;
              codingCount: number;
            }) => [itemId, codingCount],
          ),
      }).toEqual({
        id: "U_I",
        comments: ["ARCHIVE"],
        counts: [
          ["I", 1],
          ["U_I", 1],
        ],
      });
    });

    it.each([true, false])(
      "keeps valid task metadata with no items when the index lists it: %s",
      async (listedInIndex) => {
        const { reviewer, apId, threadPath } = await createCodingFixture();
        await writeFile(
          join(directory, "U.vomd"),
          JSON.stringify({
            profiles: [
              { entries: [{ id: "current", value: "Task metadata" }] },
            ],
            items: [],
          }),
        );
        const oldPath = join(directory, "historical.vomd");
        const oldContent = JSON.stringify({
          items: [{ id: "STALE", variableId: "OLD" }],
        });
        await writeFile(oldPath, oldContent);
        await db.getRepository(ApFile).save({
          apId,
          originalName: "historical.vomd",
          filePath: oldPath,
          fileSize: Buffer.byteLength(oldContent),
        });
        await db.getRepository(Ap).update(apId, {
          apIndex: {
            units: [
              {
                id: "U",
                items: [{ id: "I" }],
                dependencies: [
                  ...(listedInIndex
                    ? [{ id: "U.vomd", type: "METADATA" }]
                    : []),
                  { id: "historical.vomd", type: "METADATA" },
                  { id: "U.vocs", type: "CODING_SCHEME" },
                ],
              },
            ],
          },
        });

        const auth = headers(reviewer.token);
        const unit = await request(server)
          .get(`/api/view/ap/${apId}/units/U`)
          .set(auth)
          .expect(200);
        expect(unit.body.navigationItems).toEqual([{ id: "I" }]);
        expect(
          unit.body.dependencies.filter(
            ({ type }: { type: string }) => type === "METADATA",
          ),
        ).toEqual([expect.objectContaining({ originalName: "U.vomd" })]);
        await request(server)
          .get(threadPath)
          .query({
            targetType: CommentTargetType.CODING,
            unitId: "U",
            itemId: "STALE",
          })
          .set(auth)
          .expect(404);
      },
    );

    it("uses the Unit XML VOMD for both navigation and comment targets when the index retains an old file", async () => {
      const { reviewer, apId, threadPath } = await createCodingFixture();
      const oldFile = join(directory, "old.vomd");
      const oldContent = JSON.stringify({
        items: [{ id: "STALE", variableId: "OLD" }],
      });
      await writeFile(oldFile, oldContent);
      await db.getRepository(ApFile).save({
        apId,
        originalName: "old.vomd",
        filePath: oldFile,
        fileSize: Buffer.byteLength(oldContent),
      });
      await db.getRepository(Ap).update(apId, {
        apIndex: {
          units: [
            {
              id: "U",
              items: [{ id: "I" }],
              dependencies: [
                { id: "old.vomd", type: "METADATA" },
                { id: "U.vomd", type: "METADATA" },
                { id: "U.vocs", type: "CODING_SCHEME" },
              ],
            },
          ],
        },
      });

      const headersForReviewer = headers(reviewer.token);
      const unit = await request(server)
        .get(`/api/view/ap/${apId}/units/U`)
        .set(headersForReviewer)
        .expect(200);
      const counts = await request(server)
        .get(`${threadPath}/counts`)
        .set(headersForReviewer)
        .expect(200);
      expect(unit.body.navigationItems).toEqual([{ id: "I", variableId: "I" }]);
      expect(
        unit.body.dependencies.filter(
          ({ type }: { type: string }) => type === "METADATA",
        ),
      ).toEqual([expect.objectContaining({ originalName: "U.vomd" })]);
      expect(counts.body.counts).toEqual([
        { unitId: "U", itemId: "I", variableId: "I", count: 0, codingCount: 1 },
      ]);
    });

    it("uses the prefixed indexed ID while reading and replying to comments saved under the raw ID", async () => {
      const { apId, reviewer, target, comment, threadPath } =
        await createCodingFixture({ indexedItemId: "U_I" });
      const canonicalTarget = { ...target, itemId: "U_I" };
      const headersForReviewer = headers(reviewer.token);
      const unit = await request(server)
        .get(`/api/view/ap/${apId}/units/U`)
        .set(headersForReviewer)
        .expect(200);
      expect(unit.body.navigationItems).toEqual([
        { id: "U_I", variableId: "I", fallbackIds: ["I"] },
      ]);
      const thread = await request(server)
        .get(threadPath)
        .query(canonicalTarget)
        .set(headersForReviewer)
        .expect(200);
      expect(thread.body.comments.map(({ id }: { id: string }) => id)).toEqual([
        comment.id,
      ]);

      const replied = await request(server)
        .post(threadPath)
        .set(headersForReviewer)
        .send({
          ...canonicalTarget,
          parentCommentId: comment.id,
          commentText: "Reply to an existing comment",
        })
        .expect(201);
      expect(replied.body).toMatchObject({
        itemId: "U_I",
        parentCommentId: comment.id,
      });

      const legacyIdThread = await request(server)
        .get(threadPath)
        .query(target)
        .set(headersForReviewer)
        .expect(200);
      expect(legacyIdThread.body.target.itemId).toBe("U_I");
      expect(
        legacyIdThread.body.comments.map(({ id }: { id: string }) => id),
      ).toEqual([comment.id, replied.body.id]);
      const counts = await request(server)
        .get(`${threadPath}/counts`)
        .set(headersForReviewer)
        .expect(200);
      expect(counts.body.counts).toEqual([
        {
          unitId: "U",
          itemId: "U_I",
          itemIdAlias: "I",
          variableId: "I",
          count: 0,
          codingCount: 2,
        },
      ]);
    });

    it("restores coding comments after a temporary scheme read failure with the same file signature", async () => {
      const { apId, reviewer, target, comment, threadPath } =
        await createCodingFixture();
      const signature = (await catalog.get(apId)).signature;
      const schemePath = join(directory, "U.vocs");
      const unavailablePath = join(directory, "U.vocs.unavailable");
      await rename(schemePath, unavailablePath);
      let partialEtag: string;
      try {
        const partial = await request(server)
          .get(`${threadPath}/counts`)
          .set(headers(reviewer.token))
          .expect(200);
        expect(partial.body.codingUnitIds).toEqual([]);
        expect(partial.body.counts).toEqual([
          {
            unitId: "U",
            itemId: "I",
            variableId: "I",
            count: 0,
            codingCount: 1,
          },
        ]);
        partialEtag = partial.headers.etag;
      } finally {
        await rename(unavailablePath, schemePath);
      }

      expect((await catalog.get(apId)).signature).toBe(signature);
      const recovered = await request(server)
        .get(`${threadPath}/counts`)
        .set(headers(reviewer.token))
        .set("If-None-Match", partialEtag)
        .expect(200);
      expect(recovered.body.codingUnitIds).toEqual(["U"]);
      expect(recovered.body.counts).toEqual([
        {
          unitId: "U",
          itemId: "I",
          variableId: "I",
          count: 0,
          codingCount: 1,
        },
      ]);
      expect(recovered.headers.etag).not.toBe(partialEtag);
      const unit = await request(server)
        .get(`/api/view/ap/${apId}/units/U`)
        .set(headers(reviewer.token))
        .expect(200);
      expect(unit.body.navigationItems).toEqual(
        recovered.body.counts.map(
          ({
            itemId,
            variableId,
          }: {
            itemId: string;
            variableId?: string;
          }) => ({
            id: itemId,
            variableId,
          }),
        ),
      );
      const thread = await request(server)
        .get(threadPath)
        .query(target)
        .set(headers(reviewer.token))
        .expect(200);
      expect(thread.body.comments).toEqual([
        expect.objectContaining({
          id: comment.id,
          commentText: comment.commentText,
        }),
      ]);
    });

    it("reuses the review comment catalog when a referenced Studio comments file is missing", async () => {
      const { reviewer, threadPath } = await createCodingFixture({
        withMissingStudioFile: true,
      });
      const countsPath = `${threadPath}/counts`;
      const first = await request(server)
        .get(countsPath)
        .set(headers(reviewer.token))
        .expect(200);
      expect(first.body.codingUnitIds).toEqual(["U"]);
      expect(first.body.counts).toEqual([
        {
          unitId: "U",
          itemId: "I",
          variableId: "I",
          count: 0,
          codingCount: 1,
        },
      ]);

      const second = await request(server)
        .get(countsPath)
        .set(headers(reviewer.token))
        .expect(200);
      expect(second.body).toEqual(first.body);
      expect(parserSpy).toHaveBeenCalledTimes(1);
    });

    it.each(["U.vocs", "U.vomd"] as const)(
      "caches the review catalog while %s is absent and rebuilds it after upload",
      async (missingFile) => {
        const { apId, reviewer, threadPath } = await createCodingFixture({
          missingFile,
        });
        const signature = (await catalog.get(apId)).signature;
        const countsPath = `${threadPath}/counts`;
        const first = await request(server)
          .get(countsPath)
          .set(headers(reviewer.token))
          .expect(200);
        expect(first.body.codingUnitIds).toEqual(
          missingFile === "U.vomd" ? ["U"] : [],
        );
        expect(first.body.counts).toEqual([
          {
            unitId: "U",
            itemId: "I",
            ...(missingFile === "U.vomd" ? {} : { variableId: "I" }),
            count: 0,
            codingCount: 1,
          },
        ]);
        const cached = await request(server)
          .get(countsPath)
          .set(headers(reviewer.token))
          .expect(200);
        expect(cached.body).toEqual(first.body);
        expect(parserSpy).toHaveBeenCalledTimes(1);

        const upload = await request(server)
          .post(`/api/ap/${apId}/files/upload`)
          .set(headers(manager))
          .attach("files", Buffer.from(itemFiles[missingFile]), missingFile)
          .expect(201);
        expect(upload.body.files).toEqual([
          expect.objectContaining({ originalName: missingFile }),
        ]);
        expect((await catalog.get(apId)).signature).not.toBe(signature);

        const rebuilt = await request(server)
          .get(countsPath)
          .set(headers(reviewer.token))
          .expect(200);
        expect(rebuilt.body.codingUnitIds).toEqual(["U"]);
        expect(rebuilt.body.counts).toEqual([
          {
            unitId: "U",
            itemId: "I",
            variableId: "I",
            count: 0,
            codingCount: 1,
          },
        ]);
        expect(rebuilt.headers.etag).not.toBe(first.headers.etag);
        expect(rebuilt.body.revision).not.toBe(first.body.revision);
        expect(parserSpy).toHaveBeenCalledTimes(2);
      },
    );
  });

  it.each([1, 2, 10])(
    "completes concurrent real catalog reads and votes with a pool of %i",
    async (poolSize) => {
      if (db.options.type !== "postgres")
        throw new Error("PostgreSQL required");
      const limited = new DataSource({
        ...db.options,
        synchronize: false,
        migrationsRun: false,
        poolSize,
        extra: { max: poolSize, connectionTimeoutMillis: 1500 },
      });
      await limited.initialize();
      const directory = await mkdtemp(join(tmpdir(), "review-pool-"));
      try {
        const ap = await limited.getRepository(Ap).save({
          packageId: `pool-${poolSize}-${Date.now()}`,
          name: "Real catalog",
          apIndex: { units: [{ id: "U", items: [{ id: "I" }] }] },
        });
        await limited.getRepository(ApAccessConfig).save({
          apId: ap.id,
          accessModel: "REGISTERED" as any,
          featureConfig: {
            enableReview: true,
            enableCommenting: true,
            commentVisibilityMode: "SHARED",
            commentTargets: ["UNIT", "ITEM", "CODING"],
          },
        });
        const files = {
          "U.xml":
            "<Unit><Id>U</Id><Reference>U.vomd</Reference><CodingSchemeRef>U.vocs</CodingSchemeRef></Unit>",
          "U.vomd": JSON.stringify({
            profiles: [],
            items: [{ id: "I", variableId: "I", profiles: [] }],
          }),
          "U.vocs": "{}",
        };
        for (const [originalName, content] of Object.entries(files)) {
          const filePath = join(directory, originalName);
          await writeFile(filePath, content);
          await limited.getRepository(ApFile).save({
            apId: ap.id,
            originalName,
            filePath,
            fileSize: content.length,
          });
        }
        // All sources are real services. Their default repositories use the same
        // constrained pool, so any escaped transaction query fails this test.
        const catalog = new FileCatalogCache(limited.getRepository(ApFile));
        const parser = realItemParser(limited, catalog);
        const service = new CommentsService(
          limited.getRepository(Comment),
          new ReviewPolicyService(limited.getRepository(ApAccessConfig)),
          new ReviewItemCatalogService(
            limited.getRepository(Ap),
            catalog,
            parser,
            limited.getRepository(ApFile),
          ),
          limited.getRepository(Ap),
          new ReviewManifestService(
            limited.getRepository(Ap),
            limited.getRepository(ApFile),
          ),
        );
        const actor = () => ({
          userId: actors[1].id,
          authorLabel: "Voter",
          isManager: false,
          canParticipate: true,
        });
        for (const targetType of [
          CommentTargetType.UNIT,
          CommentTargetType.ITEM,
          CommentTargetType.CODING,
        ]) {
          const target = {
            targetType,
            unitId: "U",
            ...(targetType !== CommentTargetType.UNIT ? { itemId: "I" } : {}),
          };
          const results = await Promise.all(
            Array.from({ length: Math.max(2, poolSize) }, () =>
              service.getReviewThread(ap.id, target, actor()),
            ),
          );
          expect(
            results.every((result) => result.target.targetType === targetType),
          ).toBe(true);
          const comment = await service.createReviewComment(
            ap.id,
            { ...target, commentText: "Root" },
            {
              userId: actors[0].id,
              authorLabel: "Owner",
              isManager: false,
              canParticipate: true,
            },
          );
          const states = await Promise.all(
            Array.from({ length: Math.max(2, poolSize) }, () =>
              service.setVote(ap.id, comment.id, "UP", actor()),
            ),
          );
          expect(
            states.every(
              (state) => state.upvotes === 1 && state.myVote === "UP",
            ),
          ).toBe(true);
        }
        // Review reads and votes must never create persistent row numbers.
        expect(
          await limited
            .getRepository(ApItemRowNumber)
            .count({ where: { apId: ap.id } }),
        ).toBe(0);
        if (poolSize === 2) {
          // Hold the AP lock taken by Explorer publication. A review must still
          // finish while holding its configuration lock, even with no row numbers.
          const publishing = limited.createQueryRunner();
          await publishing.connect();
          await publishing.startTransaction();
          let reading: Promise<unknown> | undefined;
          let deadline: ReturnType<typeof setTimeout> | undefined;
          try {
            await publishing.manager.findOne(Ap, {
              where: { id: ap.id },
              lock: { mode: "pessimistic_write" },
            });
            reading = service.getReviewThread(
              ap.id,
              { targetType: CommentTargetType.ITEM, unitId: "U", itemId: "I" },
              actor(),
            );
            await Promise.race([
              reading,
              new Promise((_, reject) => {
                deadline = setTimeout(
                  () => reject(new Error("Review waits for Explorer AP lock")),
                  2000,
                );
              }),
            ]);
            await (
              app.get(ItemExplorerStateService) as any
            ).applyPublishedStateToDomain(
              ap.id,
              {
                itemProperties: { I: { note: "Published concurrently" } },
                metadataColumns: {
                  configured: true,
                  visible: ["note"],
                  order: ["note"],
                  widths: {},
                },
              },
              {
                apRepository: publishing.manager.getRepository(Ap),
                accessConfigRepository:
                  publishing.manager.getRepository(ApAccessConfig),
              },
            );
            await publishing.commitTransaction();
            expect(
              (await limited.getRepository(Ap).findOneByOrFail({ id: ap.id }))
                .itemProperties,
            ).toEqual({ I: { note: "Published concurrently" } });
          } finally {
            if (deadline) clearTimeout(deadline);
            if (publishing.isTransactionActive)
              await publishing.rollbackTransaction();
            await publishing.release();
            await reading?.catch(() => undefined);
          }
        }
        // The normal Explorer parser still persists missing numbers. Review
        // queries then reuse those numbers without changing them.
        await parser.getItemListFromFiles(ap.id);
        const persisted = await limited
          .getRepository(ApItemRowNumber)
          .find({ where: { apId: ap.id } });
        expect(persisted.length).toBeGreaterThan(0);
        await service.getReviewThread(
          ap.id,
          { targetType: CommentTargetType.ITEM, unitId: "U", itemId: "I" },
          actor(),
        );
        expect(
          await limited
            .getRepository(ApItemRowNumber)
            .find({ where: { apId: ap.id } }),
        ).toEqual(persisted);
      } finally {
        await limited.destroy();
        await rm(directory, { recursive: true, force: true });
      }
    },
  );

  it("migrates votes with constraints, transactional revisions and loss-safe rollback", async () => {
    const q = db.createQueryRunner();
    await q.connect();
    const schema = `vote_migration_${Date.now()}`;
    const ap = "10000000-0000-4000-8000-000000000001",
      comment = "10000000-0000-4000-8000-000000000002";
    try {
      await q.query(`CREATE SCHEMA "${schema}"`);
      await q.query(`SET search_path TO "${schema}"`);
      await q.query(
        `CREATE TABLE acp_access_configs (acp_id uuid PRIMARY KEY, review_revision bigint NOT NULL DEFAULT 0)`,
      );
      await q.query(
        `CREATE TABLE comments (id uuid PRIMARY KEY, acp_id uuid, deleted_at timestamptz)`,
      );
      await q.query(`INSERT INTO acp_access_configs(acp_id) VALUES ($1)`, [ap]);
      await q.query(`INSERT INTO comments(id, acp_id) VALUES ($1, $2)`, [
        comment,
        ap,
      ]);
      const migration = new CommentVotes1789500000000();
      await migration.up(q);
      const insert = `INSERT INTO comment_votes(comment_id, user_id, value) VALUES ($1, $2, 'UP')`;
      await q.startTransaction();
      await q.query(insert, [comment, ap]);
      expect(
        (await q.query(`SELECT review_revision FROM acp_access_configs`))[0]
          .review_revision,
      ).toBe("1");
      await q.rollbackTransaction();
      expect(await q.query(`SELECT * FROM comment_votes`)).toHaveLength(0);
      expect(
        (await q.query(`SELECT review_revision FROM acp_access_configs`))[0]
          .review_revision,
      ).toBe("0");
      await expect(q.query(insert, [comment, null])).rejects.toThrow();
      await q.query(insert, [comment, ap]);
      await expect(q.query(insert, [comment, ap])).rejects.toThrow();
      await expect(
        q.query(`UPDATE comment_votes SET credential_id = $1`, [ap]),
      ).rejects.toThrow();
      await expect(
        q.query(`UPDATE comment_votes SET value = 'INVALID'`),
      ).rejects.toThrow();
      await expect(migration.down(q)).rejects.toThrow("Votes exist");
      await q.query(`DELETE FROM comments`);
      expect(await q.query(`SELECT * FROM comment_votes`)).toHaveLength(0);
      await migration.down(q);
    } finally {
      await q.query(`SET search_path TO public`);
      await q.query(`DROP SCHEMA "${schema}" CASCADE`);
      await q.release();
    }
  });
  it("persists categories across rename, archival, filtering and all export formats", async () => {
    await saveConfig({
      enableReview: true,
      visibilityMode: "SHARED",
      confirmExistingComments: true,
      categories: [
        { name: " Fachlich ", archived: false },
        { name: "Redaktion", archived: false },
      ],
    });
    const category = config.categories[0];
    expect(category).toMatchObject({ name: "Fachlich", archived: false });
    expect(category.id).toEqual(expect.any(String));
    for (const actor of actors.slice(0, 4)) {
      await request(server)
        .put(configApi())
        .set(headers(actor.token))
        .send({ ...config, categories: [] })
        .expect(403);
    }
    const badCategory = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    for (const categoryId of [badCategory, "", 23]) {
      await request(server)
        .post(api())
        .set(headers(manager))
        .send({ ...item, commentText: "Invalid", categoryId })
        .expect(400);
    }
    const roots = [];
    for (const target of [
      item,
      { targetType: "UNIT", unitId: "U" },
      { targetType: "BOOKLET", bookletId: "B" },
      { ...item, targetType: "CODING" },
    ]) {
      const root = await request(server)
        .post(api())
        .set(headers(manager))
        .send({
          ...target,
          commentText: `Categorized ${target.targetType}`,
          categoryId: category.id,
        })
        .expect(201);
      expect(root.body).toMatchObject({
        categoryId: category.id,
        categoryName: "Fachlich",
      });
      roots.push(root.body);
    }
    const root = roots[0];
    const reply = await request(server)
      .post(api())
      .set(headers(actors[2].token))
      .send({
        ...item,
        parentCommentId: root.id,
        commentText: "Independent reply",
        categoryId: config.categories[1].id,
      })
      .expect(201);
    expect(reply.body.categoryId).toBe(config.categories[1].id);
    const uncategorized = await request(server)
      .post(api())
      .set(headers(manager))
      .send({ ...item, commentText: "No category" })
      .expect(201);
    expect(uncategorized.body.categoryId).toBeNull();
    const before = await request(server)
      .get(api())
      .query(item)
      .set(headers(manager))
      .expect(200);
    const staleConfig = { ...config };
    const renamed = '=SUM(A1;A2) "Fachlich"';
    await saveConfig({
      categories: config.categories.map((entry: any) =>
        entry.id === category.id
          ? { ...entry, name: renamed, archived: true }
          : entry,
      ),
    });
    await request(server)
      .put(configApi())
      .set(headers(manager))
      .send(staleConfig)
      .expect(409);
    const after = await request(server)
      .get(api())
      .query(item)
      .set(headers(manager))
      .set("If-None-Match", before.headers.etag)
      .expect(200);
    expect(after.body.revision).not.toBe(before.body.revision);
    expect(
      after.body.comments.find((entry: any) => entry.id === root.id),
    ).toMatchObject({ categoryId: category.id, categoryName: renamed });
    expect(after.body.categories).toContainEqual({
      ...category,
      name: renamed,
      archived: true,
    });
    await request(server)
      .post(api())
      .set(headers(manager))
      .send({ ...item, commentText: "Archived", categoryId: category.id })
      .expect(400);
    await request(server)
      .patch(`${api()}/${uncategorized.body.id}`)
      .set(headers(manager))
      .send({
        commentText: "New assignment",
        version: 1,
        categoryId: category.id,
      })
      .expect(400);
    await request(server)
      .patch(`${api()}/${root.id}`)
      .set(headers(actors[2].token))
      .send({ commentText: "Not mine", version: 1, categoryId: null })
      .expect(403);
    await request(server)
      .patch(`${api()}/${root.id}`)
      .set(headers(manager))
      .send({
        commentText: "Retain archived",
        version: 1,
        categoryId: category.id,
      })
      .expect(200);
    await request(server)
      .patch(`${api()}/${root.id}`)
      .set(headers(manager))
      .send({ commentText: "Legacy client retains category", version: 2 })
      .expect(200)
      .expect(({ body }) => expect(body.categoryId).toBe(category.id));
    const csv = await request(server)
      .get(`${api()}/export/mine.csv`)
      .query({ categoryId: category.id })
      .set(headers(manager))
      .expect(200);
    expect(csv.text).toContain('"Kategorie"');
    expect(csv.text).toContain("'=SUM(A1;A2)");
    expect(csv.text).not.toContain("No category");
    const ExcelJS = await import("exceljs");
    for (const scope of ["mine", "visible", "all"]) {
      const xlsx = await request(server)
        .get(`${api()}/export/${scope}.xlsx`)
        .set(headers(manager))
        .buffer(true)
        .parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("end", () => done(null, Buffer.concat(chunks)));
        })
        .expect(200);
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(xlsx.body);
      const sheet = workbook.worksheets[0];
      const exportHeaders = sheet.getRow(1).values as string[];
      const column = exportHeaders.indexOf("Kategorie");
      expect(column).toBeGreaterThan(0);
      expect(sheet.getColumn(column).values).toContain(renamed);
    }
    const uncategorizedCsv = await request(server)
      .get(`${api()}/export/mine.csv`)
      .query({ categoryId: "uncategorized" })
      .set(headers(manager))
      .expect(200);
    expect(uncategorizedCsv.text).toContain("No category");
    expect(uncategorizedCsv.text).not.toContain("Categorized");
    await request(server)
      .patch(`${api()}/${root.id}`)
      .set(headers(manager))
      .send({ commentText: "Clear category", version: 3, categoryId: null })
      .expect(200)
      .expect(({ body }) => expect(body.categoryId).toBeNull());
    await request(server)
      .patch(`${api()}/${root.id}`)
      .set(headers(manager))
      .send({ commentText: "Stale clear", version: 3, categoryId: null })
      .expect(409);
    // Include deleted comments when checking whether a category is in use.
    await request(server)
      .delete(`${api()}/${reply.body.id}`)
      .query({ version: 1 })
      .set(headers(actors[2].token))
      .expect(200);
    for (const id of config.categories.map((entry: any) => entry.id)) {
      await request(server)
        .put(configApi())
        .set(headers(manager))
        .send({
          ...config,
          categories: config.categories.filter((entry: any) => entry.id !== id),
          deletedCategoryIds: [id],
        })
        .expect(400);
    }
    await saveConfig({
      categories: [...config.categories, { name: "Unused", archived: false }],
    });
    const unused = config.categories.at(-1).id;
    await saveConfig({
      categories: config.categories.filter((entry: any) => entry.id !== unused),
      deletedCategoryIds: [unused],
    });
    const legacy = { ...config };
    delete legacy.categories;
    await saveConfig({ ...legacy, categories: undefined });
    expect(config.categories).toHaveLength(2);
    await request(server)
      .put(configApi())
      .set(headers(manager))
      .send({
        ...config,
        categories: [
          ...config.categories,
          { name: "redaktion", archived: false },
        ],
      })
      .expect(400);
    await request(server)
      .put(configApi())
      .set(headers(manager))
      .send({
        ...config,
        categories: [{ id: badCategory, name: "Foreign", archived: false }],
      })
      .expect(400);
    await request(server)
      .put(configApi())
      .set(headers(manager))
      .send({ ...config, categories: [{ name: " ", archived: false }] })
      .expect(400);
  });

  it.each(["legacy", "review"] as const)(
    "keeps the category label in a %s export while its last assignment is removed",
    async (format) => {
      const ap = await db.getRepository(Ap).save({
        packageId: `category-export-${format}-${Date.now()}`,
        name: "Category export snapshot",
        apIndex: { units: [{ id: "U", items: [{ id: "I" }] }] },
      });
      const category = {
        id: "10000000-0000-4000-8000-000000000239",
        name: "Snapshot category",
        archived: false,
      };
      await db.getRepository(ApAccessConfig).save({
        apId: ap.id,
        accessModel: "PRIVATE" as any,
        featureConfig: { commentVisibilityMode: "PRIVATE" },
        commentCategories: [category],
      });
      await db.getRepository(Comment).save({
        apId: ap.id,
        userId: actors[4].id,
        targetType: CommentTargetType.UNIT,
        targetId: "U",
        unitId: "U",
        commentText: "Snapshot comment",
        categoryId: category.id,
      });
      let entered!: () => void;
      const readingCategories = new Promise<void>((resolve) => {
        entered = resolve;
      });
      let resume!: () => void;
      const gate = new Promise<void>((resolve) => {
        resume = resolve;
      });
      let commentsRead!: () => void;
      const readingComments = new Promise<void>((resolve) => {
        commentsRead = resolve;
      });
      const originalFind = CommentsService.prototype.findByAp;
      const find = jest
        .spyOn(CommentsService.prototype, "findByAp")
        .mockImplementationOnce(async function (
          this: CommentsService,
          id: string,
        ) {
          const comments = await originalFind.call(this, id);
          commentsRead();
          return comments;
        });
      const original = ReviewPolicyService.prototype.getCommentCategories;
      const read = jest
        .spyOn(ReviewPolicyService.prototype, "getCommentCategories")
        .mockImplementationOnce(async function (
          this: ReviewPolicyService,
          id: string,
        ) {
          entered();
          await gate;
          return original.call(this, id);
        });
      const q = db.createQueryRunner();
      let writer: Promise<void> | undefined;
      let exporting: Promise<string> | undefined;
      try {
        await q.connect();
        const [{ pid }] = await q.query(`SELECT pg_backend_pid() AS pid`);
        await q.startTransaction();
        const service = app.get(CommentsService);
        exporting =
          format === "legacy"
            ? service.exportComments(ap.id).then((rows) => JSON.stringify(rows))
            : service
                .exportReviewCommentsCsv(ap.id, {
                  userId: actors[4].id,
                  isManager: true,
                  visible: true,
                })
                .then((buffer) => buffer.toString("utf8"));
        await Promise.all([readingCategories, readingComments]);
        let committed = false;
        writer = (async () => {
          // The same AP lock serializes real comment and category writes.
          await q.query(
            `SELECT id FROM acp_access_configs WHERE acp_id = $1 FOR UPDATE`,
            [ap.id],
          );
          await q.query(
            `UPDATE comments SET category_id = NULL WHERE acp_id = $1`,
            [ap.id],
          );
          await q.query(
            `UPDATE acp_access_configs SET comment_categories = '[]' WHERE acp_id = $1`,
            [ap.id],
          );
          await q.commitTransaction();
          committed = true;
        })();
        // Wait for an observed database state, so both the unlocked regression
        // and the serialized implementation are exercised without timing guesses.
        const deadline = Date.now() + 5000;
        while (!committed) {
          const [activity] = await db.query(
            `SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1`,
            [pid],
          );
          if (activity?.wait_event_type === "Lock") break;
          if (Date.now() > deadline)
            throw new Error("Category writer did not reach the database");
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        resume();
        const output = await exporting;
        await writer;
        expect(output).toContain("Snapshot comment");
        expect(output).toContain("Snapshot category");
        expect(
          (
            await db
              .getRepository(ApAccessConfig)
              .findOneByOrFail({ apId: ap.id })
          ).commentCategories,
        ).toEqual([]);
      } finally {
        resume();
        await Promise.allSettled([exporting, writer]);
        read.mockRestore();
        find.mockRestore();
        if (q.isTransactionActive) await q.rollbackTransaction();
        await q.release();
        await db.getRepository(Ap).delete(ap.id);
      }
    },
  );

  it("migrates existing comments without category assignment and protects rollback", async () => {
    const q = db.createQueryRunner();
    const schema = `category_migration_${Date.now()}`;
    try {
      await q.query(`CREATE SCHEMA "${schema}"`);
      await q.query(`SET search_path TO "${schema}"`);
      await q.query(`CREATE TABLE acp_access_configs (id uuid PRIMARY KEY)`);
      await q.query(`CREATE TABLE comments (comment_text text)`);
      await q.query(`INSERT INTO comments VALUES ('Preserved')`);
      const migration = new CommentCategories1789700000000();
      await migration.up(q);
      expect(await q.query(`SELECT * FROM comments`)).toEqual([
        { comment_text: "Preserved", category_id: null },
      ]);
      await q.query(
        `INSERT INTO acp_access_configs VALUES (gen_random_uuid(), '[{"id":"category","name":"Existing","archived":false}]')`,
      );
      await expect(migration.down(q)).rejects.toThrow(
        "rollback would lose review data",
      );
      await q.query(`UPDATE acp_access_configs SET comment_categories = '[]'`);
      await migration.down(q);
      expect(await q.query(`SELECT * FROM comments`)).toEqual([
        { comment_text: "Preserved" },
      ]);
    } finally {
      await q.query(`SET search_path TO public`);
      await q.query(`DROP SCHEMA "${schema}" CASCADE`);
      await q.release();
    }
  });
});
