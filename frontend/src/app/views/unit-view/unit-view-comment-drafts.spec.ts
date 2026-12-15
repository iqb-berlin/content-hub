import { provideZonelessChangeDetection, ɵresolveComponentResources } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import threadTemplate from '../comment-thread/item-comment-thread.component.html?raw';
import { ApiService } from '../../core/services/api.service';
import { AuthService } from '../../core/services/auth.service';
import { UnitViewComponent } from './unit-view.component';
import { ItemCommentThreadComponent } from '../comment-thread/item-comment-thread.component';

// Use the real child: a stub cannot detect draft loss when Angular destroys the view.
describe('Unit review comment drafts', () => {
  let fixture: ComponentFixture<UnitViewComponent>;
  const currentUser$ = new BehaviorSubject(null);
  let token: string | null;
  const session = (sub: string) =>
    `header.${btoa(JSON.stringify({ sub, type: 'oidc' }))}.signature`;
  const thread = () =>
    fixture.debugElement.query(By.directive(ItemCommentThreadComponent))?.componentInstance as
      | ItemCommentThreadComponent
      | undefined;
  const detect = () => {
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
  };
  const root = {
    id: 'root',
    commentText: 'Original',
    version: 1,
    createdAt: '2026-09-01T12:00:00Z',
    canEdit: true,
  };
  const api = {
    getViewUnit: vi.fn(),
    getReviewTranscripts: vi.fn().mockReturnValue(of([])),
    getReviewCommentThread: vi.fn(),
    getItemCommentThread: vi.fn(),
    getUnitCommentAvailability: vi.fn(),
    createItemComment: vi.fn(),
    createReviewComment: vi.fn(),
    updateItemComment: vi.fn(),
  };

  beforeEach(async () => {
    token = session('user-1');
    api.getViewUnit.mockImplementation((_apId: string, unitId: string) =>
      of({
        id: unitId,
        name: unitId,
        items: [],
        navigationItems: unitId === 'U' ? [{ id: 'I1' }, { id: 'I2' }] : [{ id: 'I1' }],
        dependencies: [],
      }),
    );
    api.getReviewCommentThread.mockImplementation((_apId: string, target: unknown) =>
      of({
        revision: '1',
        target,
        comments: [root],
        visibilityMode: 'GROUP',
        groups: [
          { id: 'G1', name: 'Gruppe 1' },
          { id: 'G2', name: 'Gruppe 2' },
        ],
        defaultGroupId: 'G1',
      }),
    );
    api.updateItemComment.mockReturnValue(of({}));
    api.getUnitCommentAvailability.mockImplementation((_apId: string, unitId: string) =>
      of({ codingCommentsAvailable: unitId === 'U' }),
    );
    api.getItemCommentThread.mockImplementation((_apId: string, unitId: string, itemId: string) =>
      api.getReviewCommentThread(_apId, { targetType: 'ITEM', unitId, itemId }),
    );
    api.createItemComment.mockReturnValue(of({}));
    api.createReviewComment.mockReturnValue(of({}));
    (ItemCommentThreadComponent as any).ctorParameters = () => [{ type: ApiService }];
    await ɵresolveComponentResources(async (url: string) =>
      url.endsWith('.html') ? threadTemplate : '',
    );
    await TestBed.configureTestingModule({
      imports: [UnitViewComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: AuthService, useValue: { currentUser$, getToken: () => token } },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => '' } } } },
        { provide: ApiService, useValue: api },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(UnitViewComponent);
    fixture.componentRef.setInput('apId', 'A');
    fixture.componentRef.setInput('unitId', 'U');
    fixture.componentRef.setInput('bookletId', 'B');
    fixture.componentRef.setInput('embedded', true);
    fixture.componentRef.setInput('reviewMode', true);
    fixture.componentRef.setInput('featureConfigOverride', {
      enableCommenting: true,
      commentTargets: ['UNIT', 'BOOKLET'],
    });
    fixture.detectChanges();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.clearAllMocks();
  });

  function enterDrafts() {
    thread()!.newCommentText = 'Neuer Kommentar';
    thread()!.selectedGroupId = 'G2';
    thread()!.startReply('root');
    thread()!.setReplyText('root', 'Antwortentwurf');
    thread()!.startEdit(root as any);
    thread()!.editText = 'Bearbeitungsentwurf';
    detect();
  }

  function expectDrafts() {
    expect(thread()!.newCommentText).toBe('Neuer Kommentar');
    expect(thread()!.selectedGroupId).toBe('G2');
    expect(thread()!.replyingTo).toBe('root');
    expect(thread()!.replyText('root')).toBe('Antwortentwurf');
    expect(thread()!.editingCommentId).toBe('root');
    expect(thread()!.editText).toBe('Bearbeitungsentwurf');
  }

  function enableItemComments(targets = ['UNIT', 'ITEM', 'BOOKLET']) {
    fixture.componentRef.setInput('featureConfigOverride', {
      enableCommenting: true,
      commentTargets: targets,
    });
    detect();
  }

  function select(selector: string, value: string) {
    const element = fixture.nativeElement.querySelector(selector) as HTMLSelectElement;
    expect(element).not.toBeNull();
    element.value = value;
    element.dispatchEvent(new Event('change'));
    detect();
  }

  it('uses canonical item IDs for the current unit and submits to the selected item', () => {
    api.getViewUnit.mockReturnValue(
      of({
        id: 'U',
        name: 'Aufgabe U',
        items: [
          { id: 'I1', name: 'Erstes Item' },
          { id: 'not-in-catalog', name: 'Veraltet' },
        ],
        navigationItems: [{ id: 'I1' }, { id: 'I2' }],
        dependencies: [],
      }),
    );
    fixture.componentInstance['loadUnit']();
    enableItemComments();
    select('.comment-scope-select select', 'item');
    const options = Array.from(
      fixture.nativeElement.querySelectorAll(
        '.comment-item-select option',
      ) as NodeListOf<HTMLOptionElement>,
    );
    expect(options.map((option) => option.value)).toEqual(['I1', 'I2']);
    expect(options[0].textContent).toContain('Erstes Item');
    expect(options[0].textContent).toContain('I1');
    expect(fixture.nativeElement.textContent).not.toContain('Veraltet');
    expect(thread()!.targetType).toBe('ITEM');
    expect(thread()!.unitId).toBe('U');
    expect(thread()!.itemId).toBe('I1');

    select('.comment-item-select select', 'I2');
    thread()!.newCommentText = 'Kommentar zum zweiten Item';
    thread()!.submitComment();

    expect(api.createItemComment).toHaveBeenCalledWith(
      'A',
      expect.objectContaining({
        unitId: 'U',
        itemId: 'I2',
        commentText: 'Kommentar zum zweiten Item',
      }),
    );
  });

  it('uses the canonical task label and singular reply text in the real review thread', () => {
    api.getViewUnit.mockReturnValue(of({ id: 'U', name: 'Zaubern', items: [], dependencies: [] }));
    fixture.componentInstance['loadUnit']();
    const child = thread()!;
    child.snapshot!.comments = [root, { ...root, id: 'reply', parentCommentId: 'root' }] as any;
    detect();
    expect(fixture.nativeElement.querySelector('h1').textContent).toBe('Zaubern (U)');
    expect(fixture.nativeElement.querySelector('.comment-panel-header strong').textContent).toBe(
      'Kommentare zur Aufgabe Zaubern (U)',
    );
    expect(fixture.nativeElement.textContent).not.toContain('Bewertungen sind nur');
    const toggle = fixture.nativeElement.querySelector(
      '.thread-actions .link-button',
    ) as HTMLButtonElement;
    expect(toggle.textContent?.trim()).toBe('1 Antwort aufklappen');
    toggle.click();
    detect();
    expect(toggle.textContent?.trim()).toBe('Antwort einklappen');
    expect(fixture.nativeElement.querySelectorAll('.reply-card')).toHaveLength(1);
  });

  it('keeps item, unit and booklet drafts separate and restores the selected item on return', () => {
    enableItemComments();
    select('.comment-scope-select select', 'item');
    expect(fixture.componentInstance.hasPendingComments).toBe(false);
    enterDrafts();
    select('.comment-item-select select', 'I2');
    expect(fixture.componentInstance.hasPendingComments).toBe(true);
    expect(thread()!.newCommentText).toBe('');
    thread()!.newCommentText = 'Zweites Item';
    select('.comment-scope-select select', 'unit');
    expect(thread()!.newCommentText).toBe('');
    thread()!.newCommentText = 'Aufgabenentwurf';
    select('.comment-scope-select select', 'booklet');
    expect(thread()!.newCommentText).toBe('');
    thread()!.newCommentText = 'Testheftentwurf';
    select('.comment-scope-select select', 'item');
    expect(thread()!.itemId).toBe('I2');
    expect(thread()!.newCommentText).toBe('Zweites Item');
    select('.comment-item-select select', 'I1');
    expectDrafts();

    fixture.componentRef.setInput('unitId', 'V');
    detect();
    expect(thread()!.unitId).toBe('V');
    expect(thread()!.newCommentText).toBe('');
    fixture.componentRef.setInput('unitId', 'U');
    detect();
    expect(thread()!.itemId).toBe('I1');
    expectDrafts();
  });

  it.each(['item', 'coding'] as const)(
    'preserves %s drafts when page navigation changes the comment target',
    (scope) => {
      enableItemComments(['ITEM', 'CODING']);
      select('.comment-scope-select select', scope);
      const component = fixture.componentInstance;
      component.definitionContent = JSON.stringify({
        pages: [
          { elements: [{ type: 'text' }] },
          { elements: [{ alias: 'I1', type: 'text-field' }] },
          { elements: [{ alias: 'I2', type: 'text-field' }] },
        ],
      });
      component['initializePageNavigation']();
      component.playerSessionId = 'page-navigation';
      detect();
      expect(fixture.nativeElement.querySelector('.comment-thread-shell')).toBeNull();
      component.navigateToPage(2);
      detect();
      expect(thread()!.itemId).toBe('I1');
      thread()!.newCommentText = 'Entwurf zu Item 1';
      component.navigateToPage(3);
      detect();
      expect(thread()!.itemId).toBe('I2');
      expect(thread()!.newCommentText).toBe('');
      thread()!.newCommentText = 'Entwurf zu Item 2';
      component.navigateToPage(1);
      detect();
      expect(fixture.nativeElement.querySelector('.comment-thread-shell')).toBeNull();
      select('.comment-item-select select', 'I2');
      component['updateCurrentPage']('0');
      detect();
      expect(thread()!.itemId).toBe('I2');
      expect(thread()!.newCommentText).toBe('Entwurf zu Item 2');
      component.navigateToPage(2);
      detect();
      expect(thread()!.itemId).toBe('I1');
      expect(thread()!.newCommentText).toBe('Entwurf zu Item 1');
      component.navigateToPage(3);
      detect();
      expect(thread()!.newCommentText).toBe('Entwurf zu Item 2');
    },
  );

  it.each(['ITEM', 'CODING'] as const)(
    'finishes a pending %s comment save while the player shows a page without an item',
    (targetType) => {
      const save = new Subject<unknown>();
      const createComment = targetType === 'ITEM' ? api.createItemComment : api.createReviewComment;
      createComment.mockReturnValue(save);
      enableItemComments([targetType]);
      const component = fixture.componentInstance;
      component.definitionContent = JSON.stringify({
        pages: [{ elements: [{ alias: 'I1', type: 'text-field' }] }, {}],
      });
      component['initializePageNavigation']();
      component.playerSessionId = 'page-navigation';
      detect();
      const itemThread = thread()!;
      expect(itemThread.itemId).toBe('I1');
      itemThread.newCommentText = 'Zu speichern';
      itemThread.submitComment();
      expect(createComment).toHaveBeenCalledTimes(1);

      component.navigateToPage(2);
      detect();
      expect(fixture.nativeElement.querySelector('.comment-thread-shell')).toBeNull();
      expect(thread()).toBe(itemThread);
      expect(save.observed).toBe(true);
      save.next({});
      save.complete();

      component.navigateToPage(1);
      detect();
      expect(thread()!.itemId).toBe('I1');
      expect(thread()!.busy).toBe(false);
      expect(thread()!.newCommentText).toBe('');
    },
  );

  it('discards delayed comment availability after changing the unit', () => {
    const oldCatalog = new Subject<any>();
    const currentCatalog = new Subject<any>();
    api.getUnitCommentAvailability
      .mockReturnValueOnce(oldCatalog)
      .mockReturnValueOnce(currentCatalog);
    enableItemComments(['ITEM']);
    expect(thread()).toBeUndefined();
    fixture.componentRef.setInput('unitId', 'V');
    detect();
    oldCatalog.next({ codingCommentsAvailable: true });
    detect();
    expect(thread()).toBeUndefined();

    currentCatalog.next({ codingCommentsAvailable: false });
    detect();
    expect(thread()!.unitId).toBe('V');
    expect(thread()!.itemId).toBe('I1');
    expect(api.getItemCommentThread).not.toHaveBeenCalledWith('A', 'V', 'OLD', expect.anything());
  });

  it('supports item-only review, retries availability errors and respects disabled targets', () => {
    api.getUnitCommentAvailability.mockReturnValueOnce(throwError(() => new Error('offline')));
    enableItemComments(['ITEM']);
    expect(thread()).toBeUndefined();
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain(
      'Items für die Kommentierung konnten nicht geladen werden.',
    );
    const retry = fixture.nativeElement.querySelector('.comment-items-retry') as HTMLButtonElement;
    retry.click();
    detect();
    expect(thread()!.targetType).toBe('ITEM');

    const calls = api.getUnitCommentAvailability.mock.calls.length;
    enableItemComments(['UNIT', 'BOOKLET']);
    expect(thread()!.targetType).toBe('UNIT');
    expect(fixture.nativeElement.querySelector('.comment-item-select')).toBeNull();
    expect(api.getUnitCommentAvailability).toHaveBeenCalledTimes(calls);

    api.getViewUnit.mockReturnValueOnce(
      of({ id: 'U', name: 'U', items: [], navigationItems: [], dependencies: [] }),
    );
    fixture.componentInstance['loadUnit']();
    enableItemComments(['ITEM']);
    expect(thread()).toBeUndefined();
    expect(fixture.nativeElement.querySelector('[role="status"]').textContent).toContain(
      'Für diese Aufgabe sind keine kommentierbaren Items verfügbar.',
    );
  });

  it('keeps coding drafts separate from item drafts and handles units without a coding scheme', () => {
    enableItemComments(['ITEM', 'CODING']);
    expect(thread()!.targetType).toBe('ITEM');
    thread()!.newCommentText = 'Entwurf zum Item';
    select('.comment-scope-select select', 'coding');
    expect(thread()!.targetType).toBe('CODING');
    expect(thread()!.itemId).toBe('I1');
    expect(thread()!.newCommentText).toBe('');
    thread()!.newCommentText = 'Entwurf zur Kodierung';
    select('.comment-scope-select select', 'item');
    expect(thread()!.newCommentText).toBe('Entwurf zum Item');

    enableItemComments(['CODING']);
    expect(fixture.nativeElement.querySelector('.comment-scope-select')).toBeNull();
    expect(thread()!.targetType).toBe('CODING');
    expect(thread()!.newCommentText).toBe('Entwurf zur Kodierung');

    fixture.componentRef.setInput('unitId', 'V');
    detect();
    expect(thread()).toBeUndefined();
    expect(fixture.nativeElement.querySelector('[role="status"]').textContent).toContain(
      'Für diese Aufgabe ist keine kommentierbare Kodierung verfügbar.',
    );
  });

  it('rechecks coding comment availability after loading a scheme', () => {
    api.getUnitCommentAvailability
      .mockReturnValueOnce(of({ codingCommentsAvailable: false }))
      .mockReturnValue(of({ codingCommentsAvailable: true }));
    enableItemComments(['CODING']);

    expect(thread()).toBeUndefined();
    const retry = fixture.nativeElement.querySelector('.comment-items-retry') as HTMLButtonElement;
    expect(retry?.textContent?.trim()).toBe('Kodierkommentare erneut laden');
    retry.click();
    detect();

    expect(api.getUnitCommentAvailability).toHaveBeenCalledTimes(2);
    expect(thread()?.targetType).toBe('CODING');
    expect(thread()?.itemId).toBe('I1');
    expect(fixture.nativeElement.textContent).toContain(root.commentText);
    expect(fixture.nativeElement.querySelector('.comment-items-retry')).toBeNull();
  });

  it.each(['tab', 'collapse'] as const)(
    'preserves all drafts and their group through %s changes',
    (change) => {
      enterDrafts();
      const original = thread();
      if (change === 'tab') fixture.componentInstance.activeTab = 'metadata';
      else fixture.componentInstance.reviewPanelCollapsed = true;
      detect();
      expect(thread()).toBeUndefined();
      if (change === 'tab') fixture.componentInstance.activeTab = 'comments';
      else fixture.componentInstance.reviewPanelCollapsed = false;
      detect();
      expect(thread()).not.toBe(original);
      expectDrafts();
    },
  );

  it('keeps unit and booklet drafts separate when switching comment scope', () => {
    enterDrafts();
    fixture.componentInstance.commentScope = 'booklet';
    detect();
    expect(thread()!.newCommentText).toBe('');
    expect(thread()!.editText).toBe('');
    thread()!.newCommentText = 'Testheftentwurf';
    fixture.componentInstance.commentScope = 'unit';
    detect();
    expectDrafts();
    fixture.componentInstance.commentScope = 'booklet';
    detect();
    expect(thread()!.newCommentText).toBe('Testheftentwurf');
  });

  it.each(['unit', 'item', 'booklet'] as const)(
    'keeps the %s comment editor mounted while independently toggling coding',
    async (scope) => {
      enableItemComments();
      select('.comment-scope-select select', scope);
      enterDrafts();
      await fixture.whenStable();
      const original = thread();
      const component = fixture.componentInstance;
      component.codingSchemeAsText = [
        {
          id: 'ANSWER',
          label: 'Antwort',
          source: '',
          hasManualInstruction: true,
          manualInstructionText: 'Sinngemäße Antworten akzeptieren.',
          codes: [],
        },
      ];
      detect();
      const toggle = fixture.nativeElement.querySelector(
        '.review-coding-panel button',
      ) as HTMLButtonElement;
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(fixture.nativeElement.querySelector('.coding-content')).toBeNull();

      toggle.click();
      detect();
      await fixture.whenStable();
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(component.activeTab).toBe('comments');
      expect(fixture.nativeElement.querySelector('.coding-content').textContent).toContain(
        'Sinngemäße Antworten akzeptieren.',
      );
      const filter = fixture.nativeElement.querySelector(
        'input[aria-label="Kodiervariablen filtern"]',
      ) as HTMLInputElement;
      filter.value = 'Antwort';
      filter.dispatchEvent(new Event('input'));
      detect();
      expect(thread()).toBe(original);
      expectDrafts();
      expect(fixture.nativeElement.querySelector('.new-comment-form textarea').value).toBe(
        'Neuer Kommentar',
      );

      toggle.click();
      detect();
      expect(fixture.nativeElement.querySelector('.coding-content')).toBeNull();
      expect(thread()).toBe(original);
      expectDrafts();
      toggle.click();
      detect();
      await fixture.whenStable();
      expect(
        fixture.nativeElement.querySelector('input[aria-label="Kodiervariablen filtern"]').value,
      ).toBe('Antwort');
      expect(thread()).toBe(original);
      expectDrafts();

      component.activeTab = 'metadata';
      detect();
      expect(fixture.nativeElement.querySelector('.coding-content')).not.toBeNull();
      component.activeTab = 'comments';
      detect();
      expectDrafts();
    },
  );

  it('preserves drafts across asynchronous unit loads and isolates package identities', () => {
    enterDrafts();
    const response = new Subject<any>();
    api.getViewUnit.mockReturnValueOnce(response);
    fixture.componentRef.setInput('unitId', 'V');
    detect();
    expect(thread()).toBeUndefined();
    response.next({
      id: 'V',
      name: 'V',
      items: [],
      navigationItems: [{ id: 'I1' }],
      dependencies: [],
    });
    detect();
    expect(thread()!.newCommentText).toBe('');
    thread()!.newCommentText = 'Andere Unit';
    fixture.componentRef.setInput('unitId', 'U');
    detect();
    expectDrafts();
    fixture.componentRef.setInput('apId', 'OTHER');
    detect();
    expect(thread()!.newCommentText).toBe('');
    fixture.componentRef.setInput('apId', 'A');
    detect();
    expectDrafts();
  });

  it('keeps the original edit version after remount and clears only successfully saved drafts', () => {
    enterDrafts();
    fixture.componentInstance.activeTab = 'metadata';
    detect();
    api.getReviewCommentThread.mockReturnValue(
      of({
        revision: '2',
        target: { targetType: 'UNIT', unitId: 'U' },
        comments: [{ ...root, version: 2, commentText: 'Concurrent edit' }],
        visibilityMode: 'SHARED',
      }),
    );
    fixture.componentInstance.activeTab = 'comments';
    detect();
    thread()!.saveEdit(thread()!.threadGroups[0].root!);
    expect(api.updateItemComment).toHaveBeenCalledWith('A', 'root', {
      commentText: 'Bearbeitungsentwurf',
      version: 1,
    });
    expect(thread()!.editText).toBe('');
    expect(thread()!.newCommentText).toBe('Neuer Kommentar');
    expect(thread()!.replyText('root')).toBe('Antwortentwurf');
  });

  it.each([null, session('user-2')])(
    'clears hidden drafts when the session changes',
    (nextToken) => {
      enterDrafts();
      fixture.componentInstance.activeTab = 'metadata';
      detect();
      token = nextToken;
      currentUser$.next(null);
      fixture.componentInstance.activeTab = 'comments';
      detect();
      expect(thread()!.newCommentText).toBe('');
      expect(thread()!.replyText('root')).toBe('');
      expect(thread()!.editText).toBe('');
      expect(thread()!.replyingTo).toBeNull();
    },
  );

  it('retains drafts when the same identity refreshes its profile', () => {
    enterDrafts();
    currentUser$.next(null);
    detect();
    expectDrafts();
  });
});
