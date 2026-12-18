import { Component, ElementRef, HostListener, Inject, OnDestroy, ViewChild } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { MOLECULE_LAYOUT } from './molecule-editor-layout';
import {
  getPlayerFrameSession,
  PLAYER_FRAME_RELEASED,
  PlayerFrameSession,
} from '../../core/utils/player-widget-session';

const WIDGETS: Record<string, { title: string; file: string; nativeSave?: boolean }> = {
  PERIODIC_TABLE: { title: 'Periodensystem', file: 'periodic-table.html' },
  MOLECULE_EDITOR: { title: 'Molekül-Editor', file: 'molecule-editor.html', nativeSave: true },
};
interface WidgetCall {
  player: Window;
  playerSession: PlayerFrameSession;
  widgetType: string;
  callId: string;
  widgetSession: string;
  title: string;
  url: SafeResourceUrl;
  parameters: { key: string; value: string }[];
  initialState?: string;
  state?: string;
  started: boolean;
  failed: boolean;
  nativeSave: boolean;
}

@Component({
  selector: 'app-verona-widget-host',
  standalone: true,
  template: `
    @if (active; as call) {
      <dialog #dialog aria-labelledby="verona-widget-title" (cancel)="cancel($event)">
        <header>
          <h2 id="verona-widget-title">{{ call.title }}</h2>
          <button type="button" (click)="finish(false)" aria-label="Werkzeug schließen">×</button>
        </header>
        @if (call.failed) {
          <p role="alert">
            Das Werkzeug konnte nicht geladen werden. Die bisherige Antwort bleibt erhalten.
          </p>
          <button type="button" class="btn btn-primary" (click)="retry()">Erneut versuchen</button>
        } @else {
          @if (!call.started) {
            <p role="status">Werkzeug wird geladen …</p>
          }
          <iframe
            #widgetFrame
            [src]="call.url"
            [title]="call.title"
            [class.native-save-frame]="call.nativeSave"
            (load)="onWidgetLoad()"
          ></iframe>
          @if (cannotClearSelection) {
            <p role="alert">
              Diese ASPECT-Version kann die letzte Auswahl nicht löschen. Wählen Sie ein Element
              oder brechen Sie ab, um die bisherige Antwort zu behalten.
            </p>
          }
        }
        <footer>
          <button type="button" class="btn btn-outline" (click)="finish(false)">Abbrechen</button>
          @if (!call.failed && call.nativeSave) {
            <p>Die Struktur mit „Speichern“ im Molekül-Editor übernehmen.</p>
          } @else if (!call.failed) {
            <button
              type="button"
              class="btn btn-primary"
              [disabled]="!call.started || cannotClearSelection"
              (click)="finish(true)"
            >
              Übernehmen
            </button>
          }
        </footer>
      </dialog>
    }
  `,
  styles: [
    `
      dialog {
        width: min(1100px, calc(100vw - 24px));
        max-width: none;
        max-height: calc(100dvh - 24px);
        padding: 12px;
        border: 1px solid #bcc7d0;
        border-radius: 8px;
        box-sizing: border-box;
      }
      dialog::backdrop {
        background: rgb(0 0 0 / 45%);
      }
      header,
      footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
      }
      h2 {
        margin: 0 0 8px;
        font-size: 1.25rem;
      }
      header button {
        font-size: 1.5rem;
        background: none;
        border: 0;
      }
      iframe {
        width: 100%;
        height: min(72dvh, 720px);
        border: 0;
        display: block;
      }
      /* The official molecule canvas has a 720px minimum, including its save control. */
      iframe.native-save-frame {
        height: 720px;
      }
      footer p {
        margin: 0;
        font-size: 0.875rem;
      }
      footer {
        justify-content: flex-end;
        padding-top: 8px;
      }
    `,
  ],
})
export class VeronaWidgetHostComponent implements OnDestroy {
  active: WidgetCall | null = null;
  private loadTimer?: ReturnType<typeof setTimeout>;
  private widgetDocument?: Document;
  private dialogElement?: HTMLDialogElement;
  @ViewChild('widgetFrame') private frame?: ElementRef<HTMLIFrameElement>;
  @ViewChild('dialog') set dialog(value: ElementRef<HTMLDialogElement> | undefined) {
    this.dialogElement = value?.nativeElement;
    this.dialogElement?.showModal?.();
  }
  private readonly released = (event: Event) => {
    if ((event as CustomEvent<Window>).detail === this.active?.player) {
      this.clearFrame();
      this.active = null;
    }
  };
  constructor(@Inject(DomSanitizer) private readonly sanitizer: DomSanitizer) {
    window.addEventListener(PLAYER_FRAME_RELEASED, this.released);
  }
  ngOnDestroy(): void {
    this.clearFrame();
    window.removeEventListener(PLAYER_FRAME_RELEASED, this.released);
  }

  get cannotClearSelection(): boolean {
    const call = this.active;
    return (
      !!call?.initialState &&
      call.widgetType === 'PERIODIC_TABLE' &&
      call.state === '' &&
      call.playerSession.ignoresEmptyWidgetState
    );
  }

  private clearFrame(): void {
    clearTimeout(this.loadTimer);
    this.widgetDocument?.removeEventListener('keydown', this.handleEscape, true);
    this.widgetDocument = undefined;
  }

  private startLoadTimer(): void {
    clearTimeout(this.loadTimer);
    this.loadTimer = setTimeout(() => this.loadFailed(), 12000);
  }

  private loadFailed(): void {
    if (!this.active || this.active.started) return;
    this.clearFrame();
    this.active.failed = true;
  }

  retry(): void {
    if (!this.active?.failed) return;
    // The failed frame has been removed. Ignore late messages from that attempt.
    this.active.failed = false;
    this.active.widgetSession = `widget-${crypto.randomUUID()}`;
    this.startLoadTimer();
  }

  private readonly handleEscape = (event: KeyboardEvent) => {
    if (
      event.key !== 'Escape' ||
      event.defaultPrevented ||
      this.widgetDocument?.querySelector(
        'dialog[open], [role="dialog"], [role="alertdialog"], .mat-drawer-opened',
      )
    )
      return;
    this.cancel(event);
  };

  @HostListener('window:message', ['$event'])
  onMessage(event: MessageEvent): void {
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'vopWidgetCall') {
      const source = event.source as Window | null;
      const session = source && getPlayerFrameSession(source);
      if (
        !session ||
        session.id !== data.sessionId ||
        typeof data.callId !== 'string' ||
        !data.callId ||
        typeof data.widgetType !== 'string' ||
        !Object.hasOwn(WIDGETS, data.widgetType)
      )
        return;
      // ASPECT replaces its call ID on a double activation. While the iframe is
      // loading, use the latest request without reloading it or mixing answers.
      const pending = this.active;
      if (
        pending &&
        (pending.started ||
          pending.failed ||
          pending.playerSession !== session ||
          pending.widgetType !== data.widgetType)
      )
        return;
      const widget = WIDGETS[data.widgetType];
      const initialState = typeof data.state === 'string' ? data.state : undefined;
      this.active = {
        player: source,
        playerSession: session,
        widgetType: data.widgetType,
        callId: data.callId,
        widgetSession: pending?.widgetSession ?? `widget-${crypto.randomUUID()}`,
        title: widget.title,
        url:
          pending?.url ??
          this.sanitizer.bypassSecurityTrustResourceUrl(
            `/api/shared-assets/widgets/${widget.file}`,
          ),
        started: false,
        failed: false,
        nativeSave: widget.nativeSave ?? false,
        parameters: Array.isArray(data.parameters)
          ? data.parameters
              .filter(
                (p: unknown): p is { key: string; value: string } =>
                  !!p &&
                  typeof p === 'object' &&
                  typeof (p as { key?: unknown }).key === 'string' &&
                  typeof (p as { value?: unknown }).value === 'string',
              )
              .map((p: { key: string; value: string }) => ({ key: p.key, value: p.value }))
          : [],
        initialState,
        state: initialState,
      };
      if (!pending) this.startLoadTimer();
      return;
    }
    const call = this.active;
    const widgetWindow = this.frame?.nativeElement.contentWindow;
    if (!call || call.failed || !widgetWindow || event.source !== widgetWindow) return;
    if (getPlayerFrameSession(call.player) !== call.playerSession) {
      this.clearFrame();
      this.active = null;
      return;
    }
    if (data.type === 'vowReadyNotification' && !call.started) {
      clearTimeout(this.loadTimer);
      call.started = true;
      widgetWindow.postMessage(
        {
          type: 'vowStartCommand',
          sessionId: call.widgetSession,
          parameters: call.parameters,
          ...(call.state !== undefined ? { state: call.state } : {}),
        },
        '*',
      );
    } else if (call.started && data.sessionId === call.widgetSession) {
      if (data.type === 'vowStateChangedNotification' && typeof data.state === 'string')
        call.state = data.state;
      if (data.type === 'vowReturnRequested') this.finish(data.saveState !== false);
    }
  }

  onWidgetLoad(): void {
    if (!this.active || this.active.failed) return;
    const frame = this.frame?.nativeElement;
    if (!frame || frame.contentDocument?.URL === 'about:blank') return;
    const document = frame.contentDocument;
    // Browsers also fire load for HTTP errors. Both pinned releases carry this metadata.
    if (!document?.querySelector('script#metadata')) {
      this.loadFailed();
      return;
    }
    this.widgetDocument = document;
    // The widget's button tooltips consume Escape during bubbling. Let its own
    // dialogs and element picker handle it first when those are open.
    document.addEventListener('keydown', this.handleEscape, true);
    if (!this.active.nativeSave || document.getElementById('contenthub-widget-layout')) return;
    const style = document.createElement('style');
    style.id = 'contenthub-widget-layout';
    style.textContent = MOLECULE_LAYOUT;
    document.head.append(style);
  }

  cancel(event: Event): void {
    event.preventDefault();
    this.finish(false);
  }
  finish(save: boolean): void {
    const call = this.active;
    if (save && (this.cannotClearSelection || call?.failed)) return;
    this.clearFrame();
    this.active = null;
    if (!call || getPlayerFrameSession(call.player) !== call.playerSession) return;
    // Close before Angular detaches the modal. The browser only remembers the
    // outer iframe, not the focused control within the player.
    this.dialogElement?.close();
    const opener = call.playerSession.opener;
    if (opener?.isConnected) {
      (call.player.frameElement as HTMLIFrameElement | null)?.focus({ preventScroll: true });
      opener.focus({ preventScroll: true });
    }
    if (save && call.state !== undefined && call.state !== (call.initialState ?? '')) {
      call.playerSession.onAnswerChange?.();
    }
    call.player.postMessage(
      {
        type: 'vopWidgetReturn',
        sessionId: call.playerSession.id,
        callId: call.callId,
        ...(save && call.state !== undefined ? { state: call.state } : {}),
      },
      '*',
    );
  }
}
