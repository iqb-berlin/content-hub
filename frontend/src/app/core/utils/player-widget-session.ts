// Only a frame started by one of the player views may open a widget.
const sessions = new WeakMap<Window, string>();
export const PLAYER_FRAME_RELEASED = 'contenthub-player-frame-released';

export function getPlayerFrameSession(frame: Window): string | undefined {
  return sessions.get(frame);
}

export class PlayerWidgetSession {
  // Retain the window until teardown, even if the iframe has already left the DOM.
  private frame?: Window;

  postMessage(frame: Window | null | undefined, message: unknown): void {
    if (!frame) return;
    const command = message as { type?: string; sessionId?: unknown } | null;
    if (command?.type === 'vopStartCommand') {
      this.release();
      if (typeof command.sessionId === 'string' && command.sessionId) {
        this.frame = frame;
        sessions.set(frame, command.sessionId);
      }
    }
    frame.postMessage(message, '*');
  }

  release(): void {
    if (!this.frame) return;
    const frame = this.frame;
    this.frame = undefined;
    sessions.delete(frame);
    window.dispatchEvent(new CustomEvent(PLAYER_FRAME_RELEASED, { detail: frame }));
  }
}
