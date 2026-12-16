import { afterNextRender, Directive, ElementRef, inject, OnDestroy } from '@angular/core';

@Directive({
  selector: 'dialog[appModalDialog]',
  host: { class: 'app-modal-backdrop' },
})
export class ModalDialogDirective implements OnDestroy {
  private readonly dialog = inject<ElementRef<HTMLDialogElement>>(ElementRef).nativeElement;
  private returnFocus: HTMLElement | null = null;

  constructor() {
    afterNextRender(() => {
      const { activeElement } = this.dialog.ownerDocument;
      this.returnFocus = activeElement instanceof HTMLElement ? activeElement : null;
      this.dialog.showModal();
    });
  }

  ngOnDestroy(): void {
    const target = this.returnFocus;
    if (!target) return;
    const document = this.dialog.ownerDocument;

    // Angular can detach the dialog before destruction. In that case the browser
    // drops focus to the body instead of restoring the opener.
    queueMicrotask(() => {
      if (!target.isConnected || target === document.body) return;
      if (document.activeElement === document.body) target.focus({ preventScroll: true });
      // Zoom or resizing can move the opener outside the visible area.
      if (document.activeElement === target) {
        target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    });
  }
}
