import { ElementRef } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { describe, expect, it, vi } from 'vitest';
import { VeronaWidgetHostComponent } from './verona-widget-host.component';
import { PlayerWidgetSession } from '../../core/utils/player-widget-session';

function setup(metadata?: object) {
  const contentDocument = document.implementation.createHTMLDocument();
  if (metadata) {
    const meta = contentDocument.createElement('script');
    meta.id = 'meta_data';
    meta.type = 'application/ld+json';
    meta.textContent = JSON.stringify(metadata);
    contentDocument.head.append(meta);
  }
  const player = { postMessage: vi.fn(), frameElement: { contentDocument } } as unknown as Window;
  const widget = { postMessage: vi.fn() } as unknown as Window;
  const host = new VeronaWidgetHostComponent({
    bypassSecurityTrustResourceUrl: (url: string) => url,
  } as unknown as DomSanitizer);
  host['frame'] = new ElementRef({ contentWindow: widget } as HTMLIFrameElement);
  const message = (source: Window, data: object) =>
    host.onMessage({ source, data } as MessageEvent);
  const onAnswerChange = vi.fn();
  const session = new PlayerWidgetSession(onAnswerChange);
  session.postMessage(player, { type: 'vopStartCommand', sessionId: 'player-session' });
  const call = {
    type: 'vopWidgetCall',
    sessionId: 'player-session',
    callId: 'one',
    widgetType: 'PERIODIC_TABLE',
    parameters: [{ key: 'MAX_NUMBER_OF_SELECTIONS', value: '2' }],
    state: 'H',
  };
  return {
    player,
    onAnswerChange,
    session,
    widget,
    host,
    message,
    call,
    close: () => {
      host.ngOnDestroy();
      session.release();
    },
  };
}
describe('VeronaWidgetHostComponent', () => {
  it('times out a silent widget and only accepts a fresh frame after retry', () => {
    vi.useFakeTimers();
    const s = setup();
    try {
      s.message(s.player, s.call);
      const previousSession = s.host.active!.widgetSession;
      vi.advanceTimersByTime(12000);
      expect(s.host.active!.failed).toBe(true);
      s.message(s.widget, { type: 'vowReadyNotification' });
      expect(s.widget.postMessage).not.toHaveBeenCalled();
      s.host.finish(true);
      expect(s.player.postMessage).toHaveBeenCalledTimes(1);
      s.host.retry();
      const next = { postMessage: vi.fn() } as unknown as Window;
      s.host['frame'] = new ElementRef({ contentWindow: next } as HTMLIFrameElement);
      s.message(s.widget, { type: 'vowReadyNotification' });
      expect(s.host.active!.started).toBe(false);
      s.message(next, { type: 'vowReadyNotification' });
      expect(s.host.active!.widgetSession).not.toBe(previousSession);
      expect(next.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'vowStartCommand', state: 'H' }),
        '*',
      );
      vi.advanceTimersByTime(12000);
      expect(s.host.active!.failed).toBe(false);
      s.host.finish(false);
      expect(s.onAnswerChange).not.toHaveBeenCalled();
    } finally {
      s.close();
      vi.useRealTimers();
    }
  });

  it.each([
    ['iqb-player-aspect', '3.0.1', true],
    ['iqb-player-aspect', '3.1.0', false],
    ['another-player', '3.0.1', false],
  ] as const)('handles deselection for %s %s, including native saves', (id, version, blocked) => {
    const s = setup({ id, version });
    try {
      s.message(s.player, s.call);
      const sessionId = s.host.active!.widgetSession;
      s.message(s.widget, { type: 'vowReadyNotification' });
      s.message(s.widget, { type: 'vowStateChangedNotification', sessionId, state: '' });
      expect(s.host.cannotClearSelection).toBe(blocked);
      s.message(s.widget, { type: 'vowReturnRequested', sessionId, saveState: true });
      if (blocked) {
        expect(s.host.active).not.toBeNull();
        expect(s.onAnswerChange).not.toHaveBeenCalled();
        s.host.finish(false);
        expect(s.player.postMessage).toHaveBeenLastCalledWith(
          { type: 'vopWidgetReturn', sessionId: s.call.sessionId, callId: 'one' },
          '*',
        );
      } else {
        expect(s.host.active).toBeNull();
        expect(s.onAnswerChange).toHaveBeenCalledOnce();
        expect(s.player.postMessage).toHaveBeenLastCalledWith(
          expect.objectContaining({ type: 'vopWidgetReturn', state: '' }),
          '*',
        );
      }
    } finally {
      s.close();
    }
  });

  it('starts only a registered player call and correlates both widget window and session', () => {
    const s = setup();
    s.message(s.widget, s.call);
    expect(s.host.active).toBeNull();
    s.message(s.player, { ...s.call, sessionId: 'foreign' });
    expect(s.host.active).toBeNull();
    s.message(s.player, { ...s.call, widgetType: 'constructor' });
    expect(s.host.active).toBeNull();
    s.message(s.player, s.call);
    const sessionId = s.host.active!.widgetSession;
    s.message(s.player, { type: 'vowReadyNotification' });
    expect(s.widget.postMessage).not.toHaveBeenCalled();
    s.message(s.widget, { type: 'vowReadyNotification' });
    expect(s.widget.postMessage).toHaveBeenLastCalledWith(
      { type: 'vowStartCommand', sessionId, parameters: s.call.parameters, state: 'H' },
      '*',
    );
    s.message(s.widget, { type: 'vowStateChangedNotification', sessionId: 'wrong', state: 'O' });
    expect(s.host.active!.state).toBe('H');
    s.message(s.widget, { type: 'vowStateChangedNotification', sessionId, state: '' });
    s.host.finish(true);
    expect(s.onAnswerChange).toHaveBeenCalledOnce();
    expect(s.player.postMessage).toHaveBeenLastCalledWith(
      { type: 'vopWidgetReturn', sessionId: 'player-session', callId: 'one', state: '' },
      '*',
    );
    s.close();
  });
  it('uses the latest pending call without restarting the iframe or mixing requests', () => {
    const s = setup();
    const other = { postMessage: vi.fn() } as unknown as Window;
    const otherSession = new PlayerWidgetSession();
    otherSession.postMessage(other, { type: 'vopStartCommand', sessionId: s.call.sessionId });
    try {
      s.message(s.player, s.call);
      const { widgetSession, url } = s.host.active!;
      s.message(s.player, { ...s.call, callId: 'two', parameters: [], state: undefined });
      s.message(other, { ...s.call, callId: 'unrelated' });
      s.message(s.player, { ...s.call, callId: 'another-tool', widgetType: 'MOLECULE_EDITOR' });
      expect(s.host.active!.url).toBe(url);
      s.message(s.widget, { type: 'vowReadyNotification' });
      expect(s.widget.postMessage).toHaveBeenCalledExactlyOnceWith(
        { type: 'vowStartCommand', sessionId: widgetSession, parameters: [] },
        '*',
      );
      s.message(s.widget, {
        type: 'vowStateChangedNotification',
        sessionId: widgetSession,
        state: 'O',
      });
      s.message(s.player, { ...s.call, callId: 'after-start' });
      s.host.finish(true);
      expect(s.player.postMessage).toHaveBeenLastCalledWith(
        { type: 'vopWidgetReturn', sessionId: s.call.sessionId, callId: 'two', state: 'O' },
        '*',
      );
      expect(s.onAnswerChange).toHaveBeenCalledOnce();
    } finally {
      otherSession.release();
      s.close();
    }
  });
  it.each([
    ['H', 'H'],
    [undefined, ''],
    [undefined, undefined],
  ])('keeps the existing snapshot when confirming %s as %s', (initial, state) => {
    const s = setup();
    s.message(s.player, { ...s.call, state: initial });
    s.host.active!.state = state;
    s.host.finish(true);
    expect(s.onAnswerChange).not.toHaveBeenCalled();
    s.close();
  });
  it('cancels without replacing an existing answer', () => {
    const s = setup();
    s.message(s.player, s.call);
    s.host.active!.state = 'O';
    s.host.finish(false);
    expect(s.onAnswerChange).not.toHaveBeenCalled();
    expect(s.player.postMessage).toHaveBeenLastCalledWith(
      { type: 'vopWidgetReturn', sessionId: 'player-session', callId: 'one' },
      '*',
    );
    s.close();
  });
  it('returns the molecule state when the editor requests a save', () => {
    const s = setup();
    s.message(s.player, { ...s.call, widgetType: 'MOLECULE_EDITOR' });
    expect(s.host.active!.nativeSave).toBe(true);
    const sessionId = s.host.active!.widgetSession;
    s.message(s.widget, { type: 'vowReadyNotification' });
    s.message(s.widget, { type: 'vowStateChangedNotification', sessionId, state: 'structure' });
    s.message(s.widget, { type: 'vowReturnRequested', sessionId, saveState: true });
    expect(s.host.active).toBeNull();
    expect(s.player.postMessage).toHaveBeenLastCalledWith(
      { type: 'vopWidgetReturn', sessionId: 'player-session', callId: 'one', state: 'structure' },
      '*',
    );
    s.close();
  });

  it('closes on teardown and rejects further calls from a detached frame', () => {
    const s = setup();
    s.message(s.player, s.call);
    s.session.release();
    s.message(s.player, s.call);
    expect(s.host.active).toBeNull();
    s.close();
  });

  it('discards a widget when the player navigates to another session', () => {
    const s = setup();
    s.message(s.player, s.call);
    s.session.postMessage(s.player, { type: 'vopStartCommand', sessionId: 'new-session' });
    expect(s.host.active).toBeNull();
    s.host.finish(true);
    expect(s.player.postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'vopWidgetReturn' }),
      '*',
    );
    s.close();
  });
});
