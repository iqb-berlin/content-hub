export interface PlayerFrameSession {
  readonly id: string;
  readonly ignoresEmptyWidgetState: boolean;
  readonly onAnswerChange?: () => void;
  opener?: HTMLElement | null;
}

// ASPECT #1465 was fixed in 3.1.0. Earlier players silently keep the
// previous answer on an empty return. Read the actual embedded release.
function ignoresEmptyWidgetState(doc: Document | null | undefined): boolean {
  const metadata = doc?.querySelector?.(
    'script#meta_data[type="application/ld+json"]',
  )?.textContent;
  if (!metadata) return false;
  try {
    const player = JSON.parse(metadata);
    return player?.id === 'iqb-player-aspect' && /^(?:[12]\.\d+|3\.0)\./.test(player.version);
  } catch {
    return false;
  }
}

export function aspectWidgetButton(target: Element | null): HTMLElement | null {
  return (
    target?.closest?.<HTMLElement>(
      'aspect-widget-periodic-table button, aspect-widget-molecule-editor button',
    ) ?? null
  );
}

// Only a frame started by one of the player views may open a widget.
const sessions = new WeakMap<Window, PlayerFrameSession>();
export const PLAYER_FRAME_RELEASED = 'contenthub-player-frame-released';

export function getPlayerFrameSession(frame: Window): PlayerFrameSession | undefined {
  return sessions.get(frame);
}

export class PlayerWidgetSession {
  // Retain the window until teardown, even if the iframe has already left the DOM.
  private frame?: Window;
  private stopTrackingOpener?: () => void;

  constructor(private readonly onAnswerChange?: () => void) {}

  postMessage(frame: Window | null | undefined, message: unknown): void {
    if (!frame) return;
    const command = message as { type?: string; sessionId?: unknown } | null;
    if (command?.type === 'vopStartCommand') {
      this.release();
      if (typeof command.sessionId === 'string' && command.sessionId) {
        this.frame = frame;
        const doc = (frame.frameElement as HTMLIFrameElement | null)?.contentDocument;
        const session: PlayerFrameSession = {
          id: command.sessionId,
          ignoresEmptyWidgetState: ignoresEmptyWidgetState(doc),
          onAnswerChange: this.onAnswerChange,
        };
        sessions.set(frame, session);
        // A pointer click in WebKit need not focus the button before the dialog opens.
        if (doc) {
          const remember = (event: Event) => {
            session.opener = aspectWidgetButton(event.target as Element | null);
          };
          doc.addEventListener('click', remember, true);
          this.stopTrackingOpener = () => doc.removeEventListener('click', remember, true);
        }
      }
    }
    frame.postMessage(message, '*');
  }

  release(): void {
    if (!this.frame) return;
    const frame = this.frame;
    this.stopTrackingOpener?.();
    this.stopTrackingOpener = undefined;
    this.frame = undefined;
    sessions.delete(frame);
    window.dispatchEvent(new CustomEvent(PLAYER_FRAME_RELEASED, { detail: frame }));
  }
}
