import { Component, inject, Input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../core/services/api.service';

@Component({
  selector: 'app-package-switch-link',
  imports: [RouterLink],
  template: `
    @if (name) {
      <span [title]="name">{{ name }}</span>
    }
    <a class="package-switch" routerLink="/" fragment="pakete">Paket wechseln</a>
  `,
  styles: `
    :host {
      display: flex;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
    }
    span {
      max-width: min(25vw, 22rem);
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
    :host a.package-switch,
    :host a.package-switch:hover {
      background: var(--color-primary);
      color: var(--color-on-primary);
      border: 1px solid currentColor;
      border-radius: 6px;
      padding: 6px 12px;
      font-size: 0.9rem;
      font-weight: 600;
    }
  `,
})
export class PackageSwitchLinkComponent {
  private readonly api = inject(ApiService);
  private currentId = '';
  name = '';

  @Input({ required: true }) set apId(id: string) {
    this.currentId = id;
    this.name = '';
    this.api.getPublicAps().subscribe({
      next: (aps) => {
        if (this.currentId === id) this.name = aps.find((ap) => ap.id === id)?.name ?? '';
      },
      error: () => {
        /* The switch link also works without the optional label. */
      },
    });
  }
}
