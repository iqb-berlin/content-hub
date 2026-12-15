import { BadRequestException } from "@nestjs/common";
import { ApAccessConfig, ApCredential, ApUserRole } from "../database/entities";
import { ReviewController } from "./review.controller";

describe("unit view access in capability responses", () => {
  it.each([
    ["PUBLIC", false, false, [], false, false],
    ["PUBLIC", true, false, [], false, true],
    ["PUBLIC", undefined, false, [], false, true],
    ["MANAGER", false, false, [], true, true],
    ["ADMIN", false, false, [], true, true],
    ["CREDENTIAL", false, true, ["review:participate"], true, true],
    ["CREDENTIAL", false, false, ["review:participate"], true, false],
    ["CREDENTIAL", false, true, ["item-explorer:view"], true, false],
    ["CREDENTIAL", false, true, ["review:participate"], false, false],
    ["USER", false, true, ["review:manage"], true, true],
  ])(
    "matches unit-route access for %s (unit=%s, review=%s, grants=%j, identity=%s)",
    async (
      apAccessLevel,
      enableUnitView,
      enableReview,
      grants,
      identity,
      expected,
    ) => {
      const controller = new ReviewController(
        { resolve: jest.fn().mockResolvedValue(grants) } as any,
        {} as any,
        {
          findOne: async () => ({
            featureConfig: { enableUnitView, enableReview },
          }),
        } as any,
        {} as any,
        {} as any,
      );
      const access = await controller.getCapabilities("ap", {
        apAccessLevel,
        ...(identity ? { user: { sub: "viewer" } } : {}),
      });
      expect(access.canViewUnit).toBe(expected);
    },
  );
});

describe("comment access in capability responses", () => {
  it.each([
    [false, ["review:participate"], true, true],
    [true, ["review:participate"], true, true],
    [false, ["review:manage"], true, true],
    [false, ["item-explorer:view"], true, false],
    [true, [], true, false],
    [true, ["review:participate"], false, false],
  ])(
    "keeps comment access independent of Review activation (%j)",
    async (enableReview, grants, identity, expected) => {
      const controller = new ReviewController(
        { resolve: async () => grants } as any,
        {} as any,
        { findOne: async () => ({ featureConfig: { enableReview } }) } as any,
        {} as any,
        {} as any,
      );
      const access = await controller.getCapabilities(
        "ap",
        identity ? { user: { sub: "me" } } : {},
      );
      expect(access.canReadReviewComments).toBe(expected);
    },
  );
});

describe("ReviewController stale memberships", () => {
  it.each(["user", "credential"] as const)(
    "removes a deleted %s while saving config and preserves live members and groups",
    async (kind) => {
      const config = {
        id: "config",
        apId: "ap",
        reviewConfigVersion: 1,
        reviewRevision: "0",
        featureConfig: { enableReview: true, commentVisibilityMode: "GROUP" },
        reviewGroups: [
          {
            id: "group",
            name: "Group",
            archived: false,
            members: [
              { kind, id: "deleted" },
              { kind, id: "live" },
            ],
          },
        ],
      };
      const manager = {
        findOne: jest.fn(async (entity, options) => {
          if (entity === ApAccessConfig) return config;
          expect(entity).toBe(kind === "user" ? ApUserRole : ApCredential);
          return (options.where.userId || options.where.id) === "live"
            ? {}
            : null;
        }),
        find: jest.fn(async () => []),
        save: jest.fn(async (value) => value),
        transaction: async (fn: any): Promise<any> => fn(manager),
      };
      const controller = new ReviewController(
        { assert: jest.fn() } as any,
        {} as any,
        { manager, findOne: async () => config } as any,
        { check: jest.fn() } as any,
        {} as any,
      );
      const result = await controller.configure(
        "ap",
        {
          enableReview: false,
          visibilityMode: "GROUP",
          configVersion: 1,
          groups: config.reviewGroups.map((group) => ({
            ...group,
            name: "Renamed",
            archived: true,
          })),
        },
        {},
      );
      expect(result).toEqual({
        categories: [],
        enableReview: false,
        reviewCodingMode: "FULL",
        hideReviewMetadata: false,
        hideReviewDeveloperNames: false,
        visibilityMode: "GROUP",
        configVersion: 2,
        groups: [
          {
            id: "group",
            name: "Renamed",
            archived: true,
            members: [{ kind, id: "live" }],
          },
        ],
      });
      expect(config.reviewRevision).toBe("1");
      expect(manager.save).toHaveBeenCalledWith(config);
    },
  );

  it.each(["user", "credential"] as const)(
    "rejects newly assigned invalid %s identities even if another group contains them",
    async (kind) => {
      const config = {
        id: "config",
        reviewConfigVersion: 1,
        featureConfig: { commentVisibilityMode: "GROUP" },
        reviewGroups: [
          {
            id: "old-group",
            name: "Old",
            archived: false,
            members: [{ kind, id: "deleted" }],
          },
          { id: "new-group", name: "New", archived: false, members: [] },
        ],
      };
      const manager = {
        findOne: jest.fn(async (entity) =>
          entity === ApAccessConfig ? config : null,
        ),
        save: jest.fn(),
        transaction: async (fn: any): Promise<any> => fn(manager),
      };
      const controller = new ReviewController(
        { assert: jest.fn() } as any,
        {} as any,
        { manager, findOne: async () => config } as any,
        { check: jest.fn().mockResolvedValue({ status: "READY" }) } as any,
        {} as any,
      );
      await expect(
        controller.configure(
          "ap",
          {
            enableReview: true,
            visibilityMode: "GROUP",
            configVersion: 1,
            groups: config.reviewGroups.map((group) => ({
              ...group,
              members: [{ kind, id: "deleted" }],
            })),
          },
          {},
        ),
      ).rejects.toThrow(BadRequestException);
      expect(manager.save).not.toHaveBeenCalled();
    },
  );

  it("blocks activation when the AP is not technically ready", async () => {
    const config = {
      reviewConfigVersion: 1,
      reviewRevision: "0",
      featureConfig: { enableReview: false, commentVisibilityMode: "PRIVATE" },
      reviewGroups: [],
    };
    const manager = { transaction: jest.fn() };
    const readiness = {
      check: jest.fn().mockResolvedValue({
        status: "BLOCKED",
        blockers: ["Kein Booklet"],
        warnings: [],
      }),
    };
    const controller = new ReviewController(
      { assert: jest.fn() } as any,
      {} as any,
      { manager, findOne: async () => config } as any,
      readiness as any,
      {} as any,
    );

    await expect(
      controller.configure(
        "ap",
        {
          enableReview: true,
          visibilityMode: "PRIVATE",
          configVersion: 1,
          groups: [],
        },
        {},
      ),
    ).rejects.toThrow(BadRequestException);
    expect(readiness.check).toHaveBeenCalledWith("ap");
    expect(manager.transaction).not.toHaveBeenCalled();
  });
});

describe("deleting review groups", () => {
  it.each([0, 1])(
    "allows only comment-free groups (comment count %i)",
    async (count) => {
      const config = {
        id: "cfg",
        reviewConfigVersion: 1,
        reviewRevision: "0",
        featureConfig: { enableReview: false },
        reviewGroups: [
          { id: "g", name: "Group", members: [], archived: false },
        ],
      };
      const manager: any = {
        findOne: jest.fn(async () => config),
        count: jest.fn(async () => count),
        save: jest.fn(async (x) => x),
        transaction: async (fn: any) => fn(manager),
      };
      const controller = new ReviewController(
        { assert: jest.fn() } as any,
        {} as any,
        { manager, findOne: async () => config } as any,
        {} as any,
        {} as any,
      );
      const dto = {
        configVersion: 1,
        enableReview: false,
        visibilityMode: "PRIVATE" as const,
        groups: [],
        deletedGroupIds: ["g"],
      };
      if (count) {
        await expect(controller.configure("ap", dto, {})).rejects.toThrow(
          "enthält Kommentare",
        );
        expect(manager.save).not.toHaveBeenCalled();
      } else {
        expect((await controller.configure("ap", dto, {})).groups).toEqual([]);
      }
      expect(manager.findOne).toHaveBeenCalledWith(
        ApAccessConfig,
        expect.objectContaining({ lock: { mode: "pessimistic_write" } }),
      );
      expect(manager.count).toHaveBeenCalledWith(expect.anything(), {
        where: { apId: "ap", groupId: "g" },
      });
    },
  );
  it("requires an explicit deletion confirmation", async () => {
    const config = {
      reviewConfigVersion: 1,
      featureConfig: {},
      reviewGroups: [{ id: "g" }],
    };
    const manager: any = {
      findOne: async () => config,
      transaction: async (fn: any) => fn(manager),
      save: jest.fn(),
    };
    const controller = new ReviewController(
      { assert: jest.fn() } as any,
      {} as any,
      { manager, findOne: async () => config } as any,
      {} as any,
      {} as any,
    );
    await expect(
      controller.configure(
        "ap",
        {
          configVersion: 1,
          enableReview: false,
          visibilityMode: "PRIVATE",
          groups: [],
        },
        {},
      ),
    ).rejects.toThrow("bestätigt");
    expect(manager.save).not.toHaveBeenCalled();
  });
});

describe.each(["hideReviewMetadata", "hideReviewDeveloperNames"])(
  "review setting %s",
  (setting) => {
    it.each([true, false, undefined])(
      "persists %s and preserves the setting for older clients that omit it",
      async (hidden) => {
        const config = {
          reviewConfigVersion: 1,
          reviewRevision: "0",
          featureConfig: {
            enableReview: true,
            hideReviewMetadata: true,
            hideReviewDeveloperNames: true,
            showMetadata: true,
          },
          reviewGroups: [],
        };
        const manager: any = {
          findOne: jest.fn(async () => config),
          save: jest.fn(async (value) => value),
          transaction: async (fn: any) => fn(manager),
        };
        const capabilities = { assert: jest.fn() };
        const controller = new ReviewController(
          capabilities as any,
          {} as any,
          { manager, findOne: async () => config } as any,
          {} as any,
          {} as any,
        );
        const result = await controller.configure(
          "ap",
          {
            enableReview: true,
            visibilityMode: "PRIVATE",
            configVersion: 1,
            [setting]: hidden,
          },
          {},
        );
        expect(result[setting as keyof typeof result]).toBe(hidden ?? true);
        expect(config.featureConfig.showMetadata).toBe(true);
        expect(
          (await controller.getConfig("ap", {}))[
            setting as keyof typeof result
          ],
        ).toBe(hidden ?? true);
        expect(capabilities.assert).toHaveBeenCalledWith({}, "review:manage");
        expect(manager.save).toHaveBeenCalledWith(config);
      },
    );
  },
);
