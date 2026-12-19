import { PlayerWidgetSession } from '../../core/utils/player-widget-session';
import {
  afterNextRender,
  ChangeDetectorRef,
  Component,
  OnInit,
  OnDestroy,
  OnChanges,
  ElementRef,
  Inject,
  Input,
  Injector,
  SimpleChanges,
  ViewChild,
} from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { DomSanitizer } from '@angular/platform-browser';
import { CodingAsText } from '@iqb/responses';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/services/api.service';
import {
  FeatureConfig,
  FilePreviewVomdData,
  ReviewCodingMode,
  ReviewNavigationItem,
  UnitCommentAvailability,
  UnitViewData,
} from '../../core/models/api.models';
import {
  GEOGEBRA_PLAYER_RESOURCE_BASE,
  rewriteGeoGebraAssetUrls,
} from '../../core/utils/geogebra-player-html.util';
import { BreadcrumbComponent, BreadcrumbItem } from '../../shared/components/breadcrumb.component';
import { unitLabel } from '../../shared/unit-label';
import { ItemCommentThreadComponent } from '../comment-thread/item-comment-thread.component';

import { CommentThreadDrafts } from '../comment-thread/comment-thread-drafts';
import { AuthService } from '../../core/services/auth.service';
import { PendingPersonalSessionStorageService } from '../../core/services/pending-personal-session-storage.service';
import { usesLegacyAspectDropListIds } from '../../core/services/voud-drop-lists';
import { PlayerTargetLocation, VoudService } from '../../core/services/voud.service';
import { ReviewNavigationResolver } from './review-navigation';
import {
  MIN_REVIEW_PLAYER_SCALE,
  ReviewPlayerPreviewDirective,
} from './review-player-preview.directive';
import {
  CodingVariableLike,
  mergePlayerSolutionIntoDataParts,
} from '../item-explorer/item-explorer-solution-prefill';
import { deriveReviewSolution, ReviewSolution } from './review-solution';
import { compactReviewCoding, ReviewCodingAsText, reviewCodingText } from './review-coding';

interface ReviewPageCoding {
  locations: PlayerTargetLocation[];
  directLocation?: PlayerTargetLocation;
  coding?: ReviewCodingAsText;
}

type UnitPagingMode =
  | 'buttons'
  | 'separate'
  | 'concat-scroll'
  | 'concat-scroll-snap'
  | 'view-all'
  | 'print-ids';

type ReviewCommentScope = 'unit' | 'item' | 'booklet' | 'coding';

function isUnitDefinition(dependency: { type?: string }): boolean {
  return ['unit_definition', 'unitdefinition', 'definition'].includes(
    String(dependency?.type || '').toLowerCase(),
  );
}

@Component({
  selector: 'app-unit-view',
  standalone: true,
  imports: [
    BreadcrumbComponent,
    FormsModule,
    ItemCommentThreadComponent,
    CommonModule,
    ReviewPlayerPreviewDirective,
  ],
  template: `
    @if (unit) {
      @if (!embedded) {
        <app-breadcrumb [items]="breadcrumbs" />
      }

      <div class="unit-header">
        <h1>{{ unitDisplayName }}</h1>
        <div class="unit-actions">
          @if (showMetadataToggle && !reviewMode) {
            <button
              class="btn btn-outline btn-sm btn-state"
              (click)="togglePanel()"
              [attr.aria-expanded]="panelVisible"
              aria-controls="unit-additional-data"
            >
              {{ panelVisible ? 'Zusatzdaten ausblenden' : 'Zusatzdaten anzeigen' }}
            </button>
          }
          @if (showMetadataToggle && panelVisible && !reviewMode) {
            <select
              class="btn btn-outline btn-sm panel-mode-select"
              [(ngModel)]="panelMode"
              [disabled]="isNarrowLayout"
            >
              <option value="split">Panel: Split</option>
              <option value="overlay">Panel: Overlay</option>
            </select>
          }
          @if (showDownloadBtn) {
            <button class="btn btn-outline btn-sm" (click)="downloadUnit()">
              ⬇️ Download Aufgabe
            </button>
          }
          @if (reviewMode) {
            <button
              class="btn btn-outline btn-sm btn-state"
              type="button"
              (click)="toggleSolution()"
              [disabled]="codingSchemeLoading || !interactivePlayerReady || solutionRequestPending"
              [attr.aria-pressed]="solutionVisible"
              [attr.aria-busy]="solutionRequestPending"
            >
              {{
                solutionRequestPending
                  ? 'Musterlösung wird vorbereitet …'
                  : solutionVisible
                    ? 'Musterlösung ausblenden'
                    : 'Musterlösung anzeigen'
              }}
            </button>
            <button
              type="button"
              class="btn btn-outline btn-sm btn-state fill-review-height"
              [attr.aria-pressed]="fillReviewHeight"
              title="Nutzt die volle Höhe der Vorschau. Die Darstellung der Aufgabe kann sich dadurch ändern."
              (click)="toggleReviewHeight()"
            >
              Höhe ausfüllen
            </button>
            <button
              class="btn btn-outline btn-sm btn-state review-panel-toggle"
              type="button"
              (click)="toggleReviewPanel()"
              [attr.aria-expanded]="!reviewPanelCollapsed"
              aria-controls="unit-additional-data"
            >
              <span [class.inactive]="reviewPanelCollapsed">Reviewbereich ausblenden</span>
              <span [class.inactive]="!reviewPanelCollapsed">Reviewbereich einblenden</span>
            </button>
          }
          <select
            class="btn btn-outline btn-sm"
            aria-label="Seitendarstellung der Aufgabe"
            [(ngModel)]="pagingMode"
            (change)="onPagingModeChange()"
          >
            <option value="buttons">Seiten mit Schaltflächen</option>
            <option value="separate">Einzelseiten</option>
            <option value="concat-scroll">Fortlaufend scrollen</option>
            <option value="concat-scroll-snap">Scrollen mit Einrasten</option>
            <option value="view-all">Alle Seiten (Druckansicht)</option>
            <option value="print-ids">Alle Seiten mit IDs (Druckansicht)</option>
          </select>
        </div>
      </div>

      @if (reviewMode && reviewCodingMode !== 'FULL') {
        @if (solutionRequestError) {
          <p role="alert" class="help-text">{{ solutionRequestError }}</p>
        } @else if (solutionVisible && reviewSolution.unavailableVariables.length) {
          <p role="status" class="help-text">
            Für diese Aufgabe ist nur eine teilweise Musterlösung verfügbar.
          </p>
        }
      }

      @if (showCommentBtn && !reviewMode) {
        <app-item-comment-thread
          [drafts]="commentDrafts"
          [sessionToken]="commentSessionToken"
          [apId]="apId"
          [targetType]="'UNIT'"
          [unitId]="unitId"
          [unitName]="unit.name"
          [enabled]="showCommentBtn"
        />
      }

      <div
        #unitLayout
        class="unit-layout"
        [class.with-panel]="
          (reviewMode && !reviewPanelCollapsed) || (panelVisible && resolvedPanelMode === 'split')
        "
        [class.review-mode]="reviewMode"
        [class.fill-height]="reviewMode && fillReviewHeight"
        [style.--review-panel-width.px]="reviewPanelWidth"
        [style.--review-min-scale]="minReviewPlayerScale"
        [style.--review-coding-share]="reviewCodingShare"
      >
        <div class="player-area" [class.print-mode]="printMode !== 'off'">
          <div
            class="player-container card"
            [class.print-mode]="printMode !== 'off'"
            [appReviewPlayerPreview]="reviewMode && playerSrcDoc ? unitLayout : null"
            (reviewPreviewHidden)="pauseReviewPlayerMedia()"
            #reviewPreview="reviewPlayerPreview"
          >
            @if (playerSrcDoc) {
              <div class="player-preview-clip">
                <div class="player-preview-viewport">
                  <iframe
                    #playerFrame
                    [srcdoc]="playerSrcDoc"
                    class="player-iframe"
                    [style.height]="playerHeight"
                    [class.print-mode]="printMode !== 'off'"
                    sandbox="allow-scripts allow-same-origin allow-downloads"
                    (load)="onPlayerLoaded()"
                  >
                  </iframe>
                </div>
              </div>
              @if (reviewPreview.tooSmall()) {
                <div class="player-preview-notice" role="status">
                  <strong>Abweichende Darstellung</strong>
                  <p>
                    Wählen Sie „Reviewbereich ausblenden“, um die Aufgabe in voller Größe
                    anzuzeigen.
                  </p>
                </div>
              }
            } @else {
              <div class="empty-state">
                <div style="font-size:2.5rem;margin-bottom:12px">🎮</div>
                <h3>Kein Player verfügbar</h3>
                <p>Für diese Aufgabe wurde kein Verona-Player gefunden.</p>
              </div>
            }
          </div>

          @if (totalPages > 1 && pagingMode === 'buttons') {
            <div class="page-nav">
              <button
                class="btn btn-outline"
                [disabled]="currentPage <= 1"
                (click)="navigateToPage(currentPage - 1)"
              >
                ← Vorherige Seite
              </button>
              <span class="page-info">Seite {{ currentPage }} / {{ totalPages }}</span>
              <button
                class="btn btn-outline"
                [disabled]="currentPage >= totalPages"
                (click)="navigateToPage(currentPage + 1)"
              >
                Nächste Seite →
              </button>
            </div>
          }

          @if (panelVisible && resolvedPanelMode === 'overlay' && !reviewMode) {
            <div class="panel-overlay-backdrop" (click)="closeOverlayPanel()">
              <div
                id="unit-additional-data"
                class="meta-panel card overlay"
                (click)="$event.stopPropagation()"
              >
                <div class="overlay-header">
                  <strong>Zusatzdaten</strong>
                  <button class="btn btn-outline btn-sm" (click)="togglePanel()">✕</button>
                </div>
                <ng-container [ngTemplateOutlet]="panelContent"></ng-container>
              </div>
            </div>
          }
        </div>

        @if (
          (reviewMode && !reviewPanelCollapsed) || (panelVisible && resolvedPanelMode === 'split')
        ) {
          <div id="unit-additional-data" class="meta-panel card split">
            @if (reviewMode) {
              <button
                class="panel-resize-handle"
                type="button"
                aria-label="Breite des Reviewbereichs ändern"
                title="Ziehen oder mit den Pfeiltasten verschieben"
                (pointerdown)="startReviewPanelResize($event)"
                (keydown)="resizeReviewPanelWithKeyboard($event)"
              ></button>
            }
            <ng-container [ngTemplateOutlet]="panelContent"></ng-container>
          </div>
        }
      </div>

      <ng-template #panelContent>
        @if (reviewMode && showCodingScheme) {
          <section
            class="review-coding-panel"
            [class.expanded]="reviewCodingVisible"
            aria-label="Kodierung"
          >
            <button
              class="btn btn-outline btn-sm btn-state"
              type="button"
              (click)="toggleReviewCoding()"
              [attr.aria-expanded]="reviewCodingVisible"
              aria-controls="review-coding-content"
            >
              {{ reviewCodingVisible ? 'Kodierung ausblenden' : 'Kodierung anzeigen' }}
            </button>
            @if (reviewPageItems.length > 1) {
              <label class="comment-item-select">
                Item auf dieser Seite
                <select aria-label="Item auf dieser Seite" [(ngModel)]="selectedReviewItemId">
                  @if (!selectedReviewItemId) {
                    <option value="" disabled>Item auswählen</option>
                  }
                  @for (item of reviewPageItems; track item.id) {
                    <option [value]="item.id">{{ item.label }}</option>
                  }
                </select>
              </label>
            }
            @if (reviewCodingVisible) {
              <div
                #reviewCodingContent
                id="review-coding-content"
                class="review-coding-body"
                role="region"
                aria-label="Kodierinformationen"
                tabindex="0"
              >
                <ng-container [ngTemplateOutlet]="codingContent"></ng-container>
              </div>
            }
          </section>
          @if (reviewCodingVisible) {
            <div
              class="coding-resize-handle"
              role="separator"
              tabindex="0"
              aria-orientation="horizontal"
              aria-label="Höhe der Kodierung ändern"
              aria-controls="review-coding-content"
              [attr.aria-valuemin]="minCodingShare"
              [attr.aria-valuemax]="maxCodingShare"
              [attr.aria-valuenow]="reviewCodingShare"
              [attr.aria-valuetext]="reviewCodingShare + ' % für die Kodierung'"
              title="Ziehen oder mit ↑ und ↓ verschieben. Doppelklick für gleiche Höhe."
              (pointerdown)="startReviewPanelResize($event, 'height')"
              (keydown)="resizeReviewCodingWithKeyboard($event)"
              (dblclick)="reviewCodingShare = 50"
            ></div>
          }
        }
        <div class="panel-tabs" role="group" aria-label="Zusatzdaten">
          @if (reviewMode) {
            <button
              class="tab"
              type="button"
              [class.active]="activeTab === 'comments'"
              [attr.aria-pressed]="activeTab === 'comments'"
              (click)="activeTab = 'comments'"
            >
              Kommentare
            </button>
          }
          @if (reviewTranscripts.length) {
            <button
              class="tab"
              type="button"
              [class.active]="activeTab === 'transcripts'"
              [attr.aria-pressed]="activeTab === 'transcripts'"
              (click)="activeTab = 'transcripts'"
            >
              Hörtranskripte
            </button>
          }
          @if (showMetadata) {
            <button
              class="tab"
              type="button"
              [class.active]="activeTab === 'metadata'"
              [attr.aria-pressed]="activeTab === 'metadata'"
              (click)="activeTab = 'metadata'"
            >
              Metadaten
            </button>
          }
          @if (showCodingScheme && !reviewMode) {
            <button
              class="tab"
              type="button"
              [class.active]="activeTab === 'coding'"
              [attr.aria-pressed]="activeTab === 'coding'"
              (click)="activeTab = 'coding'"
            >
              Kodierung
            </button>
          }
          @if (showRichText) {
            <button
              class="tab"
              type="button"
              [class.active]="activeTab === 'richtext'"
              [attr.aria-pressed]="activeTab === 'richtext'"
              (click)="activeTab = 'richtext'"
            >
              RichText
            </button>
          }
        </div>

        <div
          #reviewPanelScrollContent
          class="panel-content"
          (focusin)="rememberReviewCommentEditor($event)"
        >
          @if (reviewTranscriptError) {
            <p class="help-text" role="status">{{ reviewTranscriptError }}</p>
          }
          @if (activeTab === 'comments') {
            @if (commentScopeOptions.length) {
              @if (commentScopeOptions.length > 1) {
                <label class="comment-scope-select">
                  Kommentarziel
                  <select aria-label="Kommentarziel" [(ngModel)]="commentScope">
                    @for (scope of commentScopeOptions; track scope.value) {
                      <option [value]="scope.value">{{ scope.label }}</option>
                    }
                  </select>
                </label>
              }
              @if (commentScope === 'item' || commentScope === 'coding') {
                @if (commentItemsLoading) {
                  <p class="help-text" role="status">Items werden geladen …</p>
                } @else if (
                  commentItemsError || (commentScope === 'coding' && !hasCodingCommentItems)
                ) {
                  @if (commentItemsError) {
                    <p class="alert alert-error" role="alert">{{ commentItemsError }}</p>
                  } @else {
                    <p class="help-text" role="status">
                      Für diese Aufgabe ist keine kommentierbare Kodierung verfügbar.
                    </p>
                  }
                  <button
                    type="button"
                    class="btn btn-outline btn-sm comment-items-retry"
                    (click)="loadCommentItems()"
                  >
                    {{ commentItemsError ? 'Items erneut laden' : 'Kodierkommentare erneut laden' }}
                  </button>
                } @else if (commentItems.length) {
                  @if (showCommentItemPicker) {
                    <label class="comment-item-select">
                      Item
                      <select aria-label="Item" [(ngModel)]="selectedCommentItemId">
                        @if (!selectedCommentItemId) {
                          <option value="" disabled>Item zum Kommentieren auswählen</option>
                        }
                        @for (item of commentItems; track item.id) {
                          <option [value]="item.id">{{ item.label }}</option>
                        }
                      </select>
                    </label>
                  }
                  <app-item-comment-thread
                    [drafts]="commentDrafts"
                    [sessionToken]="commentSessionToken"
                    [apId]="apId"
                    [targetType]="commentScope === 'coding' ? 'CODING' : 'ITEM'"
                    [unitId]="unitId"
                    [unitName]="unit.name"
                    [itemId]="selectedCommentItemId"
                    [enabled]="true"
                    [initiallyOpen]="true"
                    [hideToggle]="true"
                  />
                } @else {
                  <p class="help-text" role="status">
                    Für diese Aufgabe sind keine kommentierbaren Items verfügbar.
                  </p>
                }
              } @else if (commentScope === 'booklet' && showBookletCommentBtn) {
                <app-item-comment-thread
                  [drafts]="commentDrafts"
                  [sessionToken]="commentSessionToken"
                  [apId]="apId"
                  [targetType]="'BOOKLET'"
                  [bookletId]="bookletId"
                  [bookletName]="bookletName"
                  [enabled]="showBookletCommentBtn"
                  [initiallyOpen]="true"
                  [hideToggle]="true"
                />
              } @else {
                <app-item-comment-thread
                  [drafts]="commentDrafts"
                  [sessionToken]="commentSessionToken"
                  [apId]="apId"
                  [targetType]="'UNIT'"
                  [unitId]="unitId"
                  [unitName]="unit.name"
                  [enabled]="showCommentBtn"
                  [initiallyOpen]="true"
                  [hideToggle]="true"
                />
              }
            } @else {
              <div class="comment-unavailable" role="status">
                <strong>Kommentare sind für dieses Konto nicht verfügbar.</strong>
                <p>
                  Die Kommentarfunktion ist deaktiviert oder es fehlt die AP-Berechtigung „Review
                  teilnehmen“.
                </p>
              </div>
            }
          }

          @if (activeTab === 'transcripts' && reviewTranscripts.length) {
            <dl class="meta-dl transcript-dl">
              @for (entry of reviewTranscripts; track $index) {
                <dt>{{ entry.label || entry.id }}</dt>
                <dd>{{ entry.value }}</dd>
              }
            </dl>
          }

          @if (activeTab === 'metadata' && showMetadata) {
            @if (metadataLoading) {
              <p class="help-text">Aufgabenmetadaten werden geladen...</p>
            } @else if (visibleUnitMetadata.length) {
              <dl class="meta-dl">
                @for (entry of visibleUnitMetadata; track entry.id) {
                  <dt>{{ entry.label || entry.id }}</dt>
                  <dd>{{ entry.value || '–' }}</dd>
                }
              </dl>
            } @else if (metadataError) {
              <p class="help-text" role="alert">{{ metadataError }}</p>
            } @else {
              <p class="help-text">Keine Aufgabenmetadaten in der VOMD-Datei verfügbar.</p>
            }
          }

          @if (activeTab === 'coding' && !reviewMode) {
            <ng-container [ngTemplateOutlet]="codingContent"></ng-container>
          }

          @if (activeTab === 'richtext') {
            <div class="richtext-content">
              @if (unit.richText) {
                <div [innerHTML]="unit.richText"></div>
              } @else {
                <p class="help-text">Keine Zusatztexte verfügbar.</p>
              }
            </div>
          }
        </div>
      </ng-template>

      <ng-template #codingContent>
        @let compact = reviewCodingMode === 'COMPACT';
        <div class="coding-content" [class.compact]="compact">
          @if (reviewMode && !compact && !codingSchemeLoading) {
            <div class="solution-info" role="status">
              <strong>{{ solutionVisible ? 'Musterlösung eingeblendet' : 'Musterlösung' }}</strong>
              <p>{{ reviewSolution.prefill.message }}</p>
              @if (printMode !== 'off') {
                <p>Zum Anzeigen der Musterlösung eine interaktive Seitendarstellung wählen.</p>
              }
              @if (solutionRequestError) {
                <p role="alert">{{ solutionRequestError }}</p>
              }
              @if (reviewSolution.unavailableVariables.length) {
                <p>
                  Ohne eindeutige Player-Lösung:
                  {{ reviewSolution.unavailableVariables.join(', ') }}
                </p>
              }
              @if (solutionVisible) {
                <p>Beim Ausblenden werden die eigenen Eingaben wiederhergestellt.</p>
              }
            </div>
          }
          @if (codingSchemeLoading) {
            <p class="help-text">Kodierung wird geladen...</p>
          } @else if (codingSchemeAsText?.length) {
            <label class="coding-filter">
              @if (!compact) {
                <span>Kodiervariablen filtern</span>
              }
              <input
                type="search"
                aria-label="Kodiervariablen filtern"
                [placeholder]="compact ? 'Kodierung durchsuchen' : 'ID, Name oder Code'"
                [(ngModel)]="codingFilterText"
              />
            </label>
            @if (!reviewMode && hiddenCodingVariableCount > 0) {
              <label class="coding-visibility-toggle">
                <input type="checkbox" [(ngModel)]="showAllCodingVariables" />
                <span>
                  Alle Variablen anzeigen
                  <small>({{ hiddenCodingVariableCount }} weitere)</small>
                </span>
              </label>
            }
            @let visibleCodings = visibleCodingSchemeAsText;
            @if (visibleCodings.length) {
              @for (coding of visibleCodings; track coding.id) {
                <section
                  class="coding-variable"
                  [class.current-coding]="reviewMode && coding.id === activeReviewCodingId"
                  [attr.data-coding-id]="coding.id"
                >
                  <h4>
                    {{ reviewMode ? coding.id : coding.label || coding.id }}
                    @if (reviewMode && coding.label && coding.label !== coding.id) {
                      <span> – {{ coding.label }}</span>
                    }
                  </h4>
                  @if (coding.showSolution) {
                    <p class="solution-reference">{{ solutionReference }}</p>
                  } @else if (compact && !coding.manualInstructionText && !coding.codes.length) {
                    <p class="help-text">
                      Keine Kodieranweisung oder darstellbare Lösung verfügbar.
                    </p>
                  }
                  @if (reviewMode && !compact && coding.source) {
                    <p class="help-text">{{ coding.source }}</p>
                  }
                  @if (reviewMode && !compact && coding.processing) {
                    <p class="help-text">{{ coding.processing }}</p>
                  }
                  @if (coding.manualInstructionText) {
                    <div class="coding-instruction">
                      @if (!compact) {
                        <strong>Variablenanweisung</strong>
                      }
                      <div [innerHTML]="coding.manualInstructionText"></div>
                    </div>
                  }
                  <div class="coding-codes">
                    @for (code of coding.codes; track code.id) {
                      <div class="coding-code">
                        <strong>{{ reviewMode ? 'Code ' : '' }}{{ code.id }}</strong>
                        @if ((!compact || coding.showScores) && typeof code.score === 'number') {
                          <span class="coding-score"
                            >({{ code.score
                            }}{{
                              reviewMode ? (code.score === 1 ? ' Punkt' : ' Punkte') : ''
                            }})</span
                          >
                        }
                        <span>{{ code.label }}</span>
                      </div>
                      @if (reviewMode && code.description && code.description !== code.label) {
                        <p>{{ code.description }}</p>
                      }
                      @if (code.manualInstructionText) {
                        <div class="coding-instruction code-instruction">
                          @if (!compact) {
                            <strong>Kodieranweisung</strong>
                          }
                          <div [innerHTML]="code.manualInstructionText"></div>
                        </div>
                      } @else if (code.instructionReference) {
                        <p class="coding-instruction code-instruction">
                          {{ code.instructionReference }}
                        </p>
                      }
                      @if (reviewMode && code.ruleSetDescriptions.length) {
                        <div class="coding-instruction code-instruction">
                          @if (!compact || code.ruleSetDescriptions.length > 1) {
                            <strong>
                              Kodierregeln:
                              {{
                                code.ruleSetOperatorAnd
                                  ? 'Alle folgenden Bedingungen müssen'
                                  : 'Mindestens eine der folgenden Bedingungen muss'
                              }}
                              zutreffen
                            </strong>
                          }
                          <ul>
                            @for (rule of code.ruleSetDescriptions; track $index) {
                              <li>{{ rule }}</li>
                            }
                          </ul>
                        </div>
                      }
                    }
                  </div>
                </section>
              }
            } @else {
              <p class="help-text">Keine passende Kodiervariable gefunden.</p>
            }
          } @else if (codingSchemeError) {
            <p class="help-text" role="alert">{{ codingSchemeError }}</p>
          } @else {
            <p class="help-text">Keine Kodierung verfügbar.</p>
          }
        </div>
      </ng-template>
    } @else {
      <div class="empty-state"><h3>Lade Aufgabe...</h3></div>
    }
  `,
  styles: [
    `
      .unit-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-bottom: 16px;
      }
      .unit-header h1 {
        margin-bottom: 0;
      }
      .unit-actions {
        display: flex;
        gap: 8px;
        align-items: center;
        flex-wrap: wrap;
      }
      .solution-info {
        margin-bottom: 16px;
        padding: 12px;
        border-left: 3px solid var(--color-primary);
        background: var(--color-bg);
        overflow-wrap: anywhere;
      }
      .solution-info p {
        margin: 8px 0 0;
      }
      .panel-mode-select {
        min-width: 150px;
      }

      .unit-layout {
        display: grid;
        grid-template-columns: 1fr;
        gap: 16px;
      }
      .unit-layout.with-panel {
        grid-template-columns: 1fr 380px;
      }
      .unit-layout.review-mode.with-panel {
        grid-template-columns: minmax(0, 1fr) var(--review-panel-width, 420px);
        align-items: start;
      }
      .unit-layout.review-mode {
        --review-content-height: max(360px, calc(100dvh - 360px));
      }

      .player-area {
        position: relative;
      }
      .player-container {
        padding: 0;
        overflow: auto;
        min-height: 600px;
      }
      .player-container.print-mode {
        display: block;
        overflow: visible;
        flex: none;
        height: auto;
        min-height: 1000px;
        border: none;
      }
      .player-iframe {
        width: 100%;
        min-height: 550px;
        border: none;
        display: block;
      }
      .player-iframe.print-mode {
        min-height: 1000px;
        height: auto;
      }
      .review-mode .player-container {
        height: var(--review-content-height);
        min-height: var(--review-content-height);
        overflow: auto;
      }
      .review-mode .player-iframe:not(.print-mode) {
        min-height: 100%;
      }
      .player-preview-clip,
      .player-preview-viewport {
        display: contents;
      }
      .review-mode .player-container.review-player-preview {
        --review-player-reference-height: calc(
          var(--review-content-height) - 2 * var(--review-player-border-width, 0px)
        );
        height: auto;
        min-height: 0;
        overflow: hidden;
      }
      .review-player-preview .player-preview-clip {
        display: block;
        position: relative;
        height: calc(var(--review-player-reference-height) * var(--review-player-scale));
        overflow: clip;
      }
      .review-player-preview .player-preview-viewport {
        display: block;
        position: absolute;
        inset: 0 auto auto 0;
        width: var(--review-player-reference-width);
        height: var(--review-player-reference-height);
        overflow: auto;
        transform: scale(var(--review-player-scale));
        transform-origin: top left;
      }
      .review-player-preview-too-small .player-preview-clip {
        height: 0;
        visibility: hidden;
      }
      .player-preview-notice {
        padding: 16px;
      }
      .review-mode .player-iframe.print-mode {
        height: 100% !important;
        min-height: 100%;
      }

      .page-nav {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: center;
        gap: 16px;
        margin-top: 12px;
      }
      .page-info {
        white-space: nowrap;
        font-size: 0.9rem;
        font-weight: 500;
        color: var(--color-text-secondary);
      }

      .meta-panel {
        max-height: calc(100vh - 180px);
        overflow-y: auto;
      }
      .meta-panel.split {
        max-height: calc(100vh - 180px);
      }
      .review-mode .meta-panel.split {
        position: sticky;
        top: 16px;
        display: flex;
        flex-direction: column;
        box-sizing: border-box;
        height: var(--review-content-height);
        max-height: var(--review-content-height);
        overflow: hidden;
      }
      .review-coding-panel {
        display: flex;
        flex-direction: column;
        flex: none;
        min-height: 0;
        margin-bottom: 12px;
      }
      .review-coding-panel.expanded {
        flex: var(--review-coding-share) 1 0;
        margin-bottom: 0;
        overflow-y: auto;
      }
      .review-coding-panel > button {
        flex: none;
        align-self: flex-start;
      }
      .review-coding-body {
        flex: 1;
        min-height: 48px;
        margin-top: 8px;
        overflow-y: auto;
        scrollbar-gutter: stable;
      }
      .review-coding-panel ~ .panel-tabs {
        margin-top: 0;
      }
      .review-mode .meta-panel.split .panel-content {
        flex: calc(100 - var(--review-coding-share)) 1 0;
        min-height: 0;
        overflow-y: auto;
      }
      .review-mode .player-container.print-mode:not(.review-player-preview) {
        height: var(--review-content-height);
        min-height: var(--review-content-height);
        max-height: var(--review-content-height);
        overflow: auto;
      }
      .review-mode .player-area.print-mode {
        height: var(--review-content-height);
        min-height: 0;
        overflow: hidden;
      }
      :host-context(.review-workspace:fullscreen) .unit-layout.review-mode,
      :host-context(.review-workspace.fullscreen-fallback) .unit-layout.review-mode {
        --review-content-height: max(360px, calc(100dvh - 220px));
      }
      .panel-resize-handle {
        position: absolute;
        inset: 0 auto 0 0;
        z-index: 2;
        width: 14px;
        min-height: 100%;
        padding: 0;
        border: 0;
        border-left: 3px solid transparent;
        background: transparent;
        cursor: col-resize;
        touch-action: none;
        user-select: none;
      }
      .panel-resize-handle:hover,
      .panel-resize-handle:focus-visible {
        border-left-color: var(--color-primary-light);
        outline: none;
      }
      .panel-resize-handle::after {
        content: '';
        position: absolute;
        top: 50%;
        left: 3px;
        width: 4px;
        height: 40px;
        border-radius: 4px;
        background: var(--color-border);
        transform: translateY(-50%);
      }
      .panel-resize-handle:hover::after,
      .panel-resize-handle:focus-visible::after {
        background: var(--color-primary-light);
      }

      .panel-overlay-backdrop {
        position: absolute;
        inset: 0;
        border-radius: var(--radius);
        background: rgba(15, 23, 42, 0.18);
        display: flex;
        justify-content: flex-end;
        z-index: 25;
      }
      .meta-panel.overlay {
        width: min(420px, 100%);
        height: 100%;
        max-height: none;
        margin: 0;
        border-radius: 0 var(--radius) var(--radius) 0;
        border-left: 1px solid var(--color-border);
      }
      .overlay-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin: -24px -24px 12px;
        padding: 16px 24px 8px;
        border-bottom: 1px solid var(--color-border);
        background: #fff;
        position: sticky;
        top: -24px;
        z-index: 2;
      }

      .panel-tabs {
        display: flex;
        flex-wrap: wrap;
        flex: none;
        gap: 0;
        border-bottom: 1px solid var(--color-border);
        margin: -24px -24px 16px;
        padding: 0 24px;
      }
      .tab {
        background: none;
        border: none;
        padding: 10px 16px;
        font-size: 0.85rem;
        font-weight: 500;
        cursor: pointer;
        color: var(--color-text-secondary);
        border-bottom: 2px solid transparent;
        font-family: inherit;
        transition: all 0.15s;
      }
      .tab:hover {
        color: var(--color-text);
      }
      .tab.active {
        color: var(--color-primary);
        border-bottom-color: var(--color-primary);
        font-weight: 700;
      }

      .meta-dl {
        display: grid;
        grid-template-columns: auto minmax(0, 1fr);
        gap: 8px 20px;
        font-size: 0.9rem;
      }
      .meta-dl dt {
        font-weight: 600;
        color: var(--color-text-secondary);
      }
      .meta-dl dd {
        margin: 0;
        overflow-wrap: anywhere;
      }
      .transcript-dl {
        display: block;
      }
      .transcript-dl dt {
        margin-bottom: 6px;
      }
      .transcript-dl dd {
        margin-bottom: 16px;
        white-space: pre-wrap;
      }

      h4 {
        font-size: 0.95rem;
        margin: 16px 0 8px;
      }
      .coding-content,
      .richtext-content {
        font-size: 0.9rem;
      }
      .coding-filter {
        display: grid;
        gap: 6px;
        margin-bottom: 12px;
        font-size: 0.82rem;
        font-weight: 600;
      }
      .coding-filter input {
        width: 100%;
        min-width: 0;
        padding: 8px 10px;
        border: 1px solid var(--color-border);
        border-radius: 6px;
        font: inherit;
      }
      .coding-visibility-toggle {
        display: flex;
        align-items: center;
        gap: 8px;
        margin: -2px 0 12px;
        color: var(--color-text-secondary);
        font-size: 0.82rem;
        cursor: pointer;
      }
      .coding-visibility-toggle input {
        margin: 0;
      }
      .coding-variable {
        padding: 12px;
        border: 1px solid var(--color-border);
        border-radius: 8px;
        background: rgba(0, 0, 0, 0.02);
      }
      .coding-variable + .coding-variable {
        margin-top: 12px;
      }
      .coding-variable.current-coding {
        border-color: var(--color-primary);
      }
      .coding-variable h4 {
        margin-top: 0;
        color: var(--color-primary);
      }
      .coding-codes {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .coding-code {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        gap: 8px;
      }
      .coding-score {
        color: var(--color-success);
        font-weight: 600;
      }
      .coding-instruction {
        overflow-wrap: anywhere;
        margin: 8px 0;
        padding: 8px;
        border-left: 3px solid #f39c12;
        background: rgba(243, 156, 18, 0.06);
      }
      .code-instruction {
        margin: 0 0 6px 24px;
        font-size: 0.82rem;
      }
      .compact .coding-filter {
        margin-bottom: 8px;
      }
      .compact .coding-filter input {
        padding: 6px 9px;
      }
      .compact .coding-codes {
        gap: 3px;
      }
      .compact .coding-score {
        color: var(--color-primary);
      }
      .compact .coding-variable {
        padding: 10px;
        overflow-wrap: anywhere;
        background: var(--color-surface);
      }
      .compact .coding-variable h4 {
        margin: 0 0 6px;
      }
      .compact .solution-reference {
        margin: 0;
      }
      .compact .solution-reference + .coding-codes:not(:empty) {
        margin-top: 6px;
      }
      .compact .coding-instruction {
        margin: 0 0 4px;
        padding: 0;
        border: 0;
        background: none;
        font-size: inherit;
        line-height: 1.5;
      }
      .compact .coding-instruction ul {
        margin: 0;
        padding-left: 1.25rem;
      }
      .compact .coding-instruction ul:has(> li:only-child) {
        padding-left: 0;
        list-style: none;
      }
      .coding-content :first-child,
      .richtext-content :first-child {
        margin-top: 0;
      }
      .help-text {
        color: var(--color-text-secondary);
        font-size: 0.85rem;
      }
      .comment-unavailable {
        padding: 12px;
        border-left: 3px solid var(--color-warning, #f39c12);
        background: rgba(243, 156, 18, 0.06);
      }
      .comment-unavailable p {
        margin: 6px 0 0;
        color: var(--color-text-secondary);
        font-size: 0.85rem;
      }
      .comment-scope-select,
      .comment-item-select {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        margin-bottom: 12px;
        font-size: 0.85rem;
        font-weight: 600;
      }
      .comment-scope-select select {
        min-width: 130px;
      }
      .comment-item-select select {
        flex: 1;
        min-width: 0;
      }

      @media (max-width: 1100px) {
        .unit-layout.with-panel {
          grid-template-columns: minmax(0, 1fr);
        }
        .panel-mode-select {
          opacity: 0.7;
        }
        .meta-panel.overlay {
          width: 100%;
          border-radius: var(--radius);
          border-left: none;
        }
        .overlay-header {
          position: static;
          margin-top: -24px;
        }
      }

      @media (max-width: 900px) {
        .unit-header {
          flex-direction: column;
          gap: 12px;
          align-items: flex-start;
        }
      }
    `,
  ],
})
export class UnitViewComponent implements OnInit, OnChanges, OnDestroy {
  private readonly widgetSession = new PlayerWidgetSession(() => this.playerInputHandler());
  @ViewChild('playerFrame') playerFrame!: ElementRef<HTMLIFrameElement>;
  @ViewChild(ReviewPlayerPreviewDirective)
  private reviewPlayerPreview?: ReviewPlayerPreviewDirective;
  @ViewChild('reviewPanelScrollContent')
  private reviewPanelScrollContent?: ElementRef<HTMLElement>;
  @ViewChild('reviewCodingContent')
  private reviewCodingContent?: ElementRef<HTMLElement>;
  private reviewCommentEditor: HTMLTextAreaElement | null = null;

  @Input() apId = '';
  @Input() unitId = '';
  @Input() bookletId = '';
  @Input() bookletName = '';
  @Input() embedded = false;
  @Input() reviewMode = false;
  @Input() featureConfigOverride: FeatureConfig | null = null;

  unit: UnitViewData | null = null;
  playerSrcDoc: any = null;
  breadcrumbs: BreadcrumbItem[] = [];
  playerHeight = '100%';
  pagingMode: UnitPagingMode = 'buttons';

  // Page navigation
  currentPage = 1;
  totalPages = 1;
  private playerPageIds: (string | number)[] = [];
  private definitionHasSingleScrollPage = false;
  // The player ID stays stable when validPages omits or reorders pages.
  private currentPlayerPageId = '0';
  playerSessionId: string | null = null;
  private personalResponseSession = false;

  // Panel state
  panelVisible = false;
  panelMode: 'split' | 'overlay' = 'split';
  activeTab: 'comments' | 'transcripts' | 'metadata' | 'coding' | 'richtext' = 'metadata';
  isNarrowLayout = false;
  reviewPanelCollapsed = false;
  fillReviewHeight = false;
  reviewCodingVisible = false;
  readonly solutionReference = 'Siehe Musterlösung';
  private activeReviewCoding?: ReviewCodingAsText;
  private reviewCodingTargets: ReviewPageCoding[] = [];
  private reviewItemTargets = new Map<string, ReviewPageCoding>();

  get activeReviewCodingId(): string {
    return this.activeReviewCoding?.id || '';
  }
  readonly minReviewPlayerScale = MIN_REVIEW_PLAYER_SCALE;
  readonly minCodingShare = 30;
  readonly maxCodingShare = 70;
  reviewCodingShare = 50;
  reviewPanelWidth = 360;

  // Feature config
  showMetadata = false;
  reviewCodingMode: ReviewCodingMode = 'FULL';
  showCodingScheme = false;
  showRichText = false;
  showMetadataToggle = false;
  showCommentBtn = false;
  showItemCommentBtn = false;
  showCodingCommentBtn = false;
  showBookletCommentBtn = false;
  showDownloadBtn = false;
  showAudioVideoCodingVariables = true;
  hideReviewDeveloperNames = false;
  commentScope: ReviewCommentScope = 'unit';
  private reviewItems: (ReviewNavigationItem & { label: string })[] = [];
  reviewPageItems: typeof this.reviewItems = [];
  commentItemsLoading = false;
  commentItemsError = '';
  codingCommentsAvailable = false;
  private additionalCommentItems: NonNullable<UnitCommentAvailability['additionalItems']> = [];
  private historicalCommentItemId = '';
  private reviewItemId = '';
  private manualReviewItemSelection = false;

  get commentItems(): typeof this.reviewItems {
    if (!this.showItemCommentBtn && !this.showCodingCommentBtn) return [];
    const active =
      this.commentScope !== 'coding' || this.codingCommentsAvailable ? this.reviewItems : [];
    const activeIds = new Set(active.map(({ id }) => id));
    return [...active, ...this.additionalItemsForScope.filter(({ id }) => !activeIds.has(id))];
  }

  private get additionalItemsForScope() {
    const type =
      this.commentScope === 'coding' ? 'CODING' : this.commentScope === 'item' ? 'ITEM' : undefined;
    return type
      ? this.additionalCommentItems.filter(({ targetTypes }) => targetTypes.includes(type))
      : [];
  }

  get hasCodingCommentItems(): boolean {
    return this.codingCommentsAvailable || this.additionalItemsForScope.length > 0;
  }

  get showCommentItemPicker(): boolean {
    return (
      !(this.reviewMode && this.showCodingScheme && this.reviewPageItems.length > 1) ||
      this.additionalItemsForScope.length > 0 ||
      (this.commentScope === 'coding' && !this.codingCommentsAvailable)
    );
  }

  get selectedCommentItemId(): string {
    if (!this.showItemCommentBtn && !this.showCodingCommentBtn) return '';
    if (this.additionalItemsForScope.some(({ id }) => id === this.historicalCommentItemId))
      return this.historicalCommentItemId;
    if (this.commentScope === 'coding' && !this.codingCommentsAvailable)
      return this.additionalItemsForScope.some(({ id }) => id === this.reviewItemId)
        ? this.reviewItemId
        : '';
    return this.reviewItemId;
  }

  set selectedCommentItemId(value: string) {
    if (this.additionalItemsForScope.some(({ id }) => id === value)) {
      this.historicalCommentItemId = value;
    } else {
      this.selectedReviewItemId = value;
    }
  }

  get selectedReviewItemId(): string {
    return this.reviewItemId;
  }

  set selectedReviewItemId(value: string) {
    this.historicalCommentItemId = '';
    this.manualReviewItemSelection = !!value;
    this.reviewItemId = value;
    this.setActiveReviewCoding(this.reviewItemTargets.get(value)?.coding);
  }

  get commentScopeOptions(): { value: ReviewCommentScope; label: string }[] {
    const scopes: { value: ReviewCommentScope; label: string; enabled: boolean }[] = [
      { value: 'unit', label: 'Aufgabe', enabled: this.showCommentBtn },
      { value: 'item', label: 'Item', enabled: this.showItemCommentBtn },
      { value: 'booklet', label: 'Testheft', enabled: this.showBookletCommentBtn },
      { value: 'coding', label: 'Kodierung', enabled: this.showCodingCommentBtn },
    ];
    return scopes.filter((scope) => scope.enabled);
  }
  readonly commentDrafts = new CommentThreadDrafts();

  get hasPendingComments(): boolean {
    return this.commentDrafts.hasChanges;
  }
  commentSessionToken = 0;
  private commentIdentity: string | null = null;
  private authSubscription: Subscription | null = null;
  codingFilterText = '';
  showAllCodingVariables = false;
  unitMetadata: FilePreviewVomdData['unitProfiles'] = [];
  reviewTranscripts: FilePreviewVomdData['unitProfiles'] = [];
  reviewTranscriptError = '';
  metadataLoading = false;
  metadataError = '';
  codingSchemeAsText: ReviewCodingAsText[] | null = null;
  codingSchemeLoading = false;
  codingSchemeError = '';
  solutionVisible = false;
  solutionRequestPending = false;
  solutionRequestError = '';
  reviewSolution: ReviewSolution = deriveReviewSolution([], [], () => undefined);
  private codingVariables: CodingVariableLike[] = [];
  private responseData: Record<string, unknown> = {};
  private responseDataTimes: Record<string, number> = {};
  private retiringResponseSource: { window: Window; sessionId: string } | null = null;
  private responseChangedAt: number | null = null;
  private playerInputDocument: Document | null = null;
  private restoreReviewPrintOverflow?: () => void;
  private readonly playerMediaPlayHandler = (event: Event) => {
    const MediaElement = this.playerInputDocument?.defaultView?.HTMLMediaElement;
    if (
      this.reviewPlayerPreview?.tooSmall() &&
      MediaElement &&
      event.target instanceof MediaElement
    ) {
      event.target.pause();
    }
  };
  private playerDragStart: { x: number; y: number; pointerId: number } | null = null;
  private solutionRequestTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly playerInputHandler = () => {
    if (this.reviewMode && !this.solutionVisible && this.printMode === 'off')
      this.responseChangedAt = Date.now();
  };
  private readonly playerDragStartHandler = (event: PointerEvent) => {
    if (
      !(event.target as Element | null)?.closest?.(
        '[data-aspect-draggable="true"], .cdk-drag, [draggable="true"]',
      )
    )
      return;
    this.playerDragStart = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
  };
  private readonly playerDragEndHandler = (event: PointerEvent) => {
    const start = this.playerDragStart;
    this.playerDragStart = null;
    if (
      start &&
      start.pointerId === event.pointerId &&
      Math.hypot(event.clientX - start.x, event.clientY - start.y) >= 5
    ) {
      this.playerInputHandler();
    }
  };
  private readonly playerDragCancelHandler = () => {
    this.playerDragStart = null;
  };
  private readonly playerControlHandler = (event: Event) => {
    const key = (event as KeyboardEvent).key;
    if (
      event.type === 'keydown' &&
      !['Enter', ' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(key)
    )
      return;
    const selector =
      '[role="option"], button[role="radio"], button[role="checkbox"], button[role="switch"]' +
      // Older ASPECT players use pressed buttons and report the change after a delay.
      (event.type === 'keydown'
        ? ', [role="combobox"]'
        : ', aspect-cloze aspect-toggle-button button[aria-pressed="false"]');
    const control = (event.target as Element | null)?.closest?.(selector);
    if (!control || control.getAttribute('aria-disabled') === 'true') return;
    const isArrow = event.type === 'keydown' && key.startsWith('Arrow');
    if (
      !isArrow &&
      (control.getAttribute('aria-selected') === 'true' ||
        (control.getAttribute('role') === 'radio' &&
          control.getAttribute('aria-checked') === 'true'))
    )
      return;
    this.playerInputHandler();
  };
  private readonly voud = new VoudService();
  private playerRefreshTimer: ReturnType<typeof setTimeout> | null = null;

  definitionContent: string | null = null;
  private useLegacyDropListIds = false;
  private playerFrameReady = false;
  private unitLoadToken = 0;
  private initialized = false;
  private startSessionCounter = 0;
  private featureConfigRequest: Subscription | null = null;
  private unitRequest: Subscription | null = null;
  private metadataRequest: Subscription | null = null;
  private transcriptsRequest: Subscription | null = null;
  private commentItemsRequest: Subscription | null = null;
  private commentItemsLoadToken = 0;
  private unitAbortController: AbortController | null = null;
  private applyPanelResize?: (event: PointerEvent) => void;
  private panelResizePointerId: number | null = null;
  private panelResizeHandle: HTMLElement | null = null;

  private messageHandler = this.onPlayerMessage.bind(this);
  private resizeHandler = this.onWindowResize.bind(this);
  private panelResizeMoveHandler = (event: PointerEvent) => {
    if (event.pointerId !== this.panelResizePointerId) return;
    if (!(event.buttons & 1)) {
      this.stopReviewPanelResize();
      return;
    }
    this.applyPanelResize?.(event);
    this.changeDetector.markForCheck();
  };
  private panelResizeEndHandler = (event: PointerEvent) => {
    if (event.pointerId === this.panelResizePointerId) this.stopReviewPanelResize();
  };
  private panelResizeBlurHandler = () => this.stopReviewPanelResize();
  private autoResizeInterval: any;

  constructor(
    @Inject(ActivatedRoute) private route: ActivatedRoute,
    @Inject(ApiService) public api: ApiService,
    @Inject(DomSanitizer) private sanitizer: DomSanitizer,
    @Inject(ChangeDetectorRef) private changeDetector: ChangeDetectorRef,
    @Inject(AuthService) private auth: AuthService,
    @Inject(PendingPersonalSessionStorageService)
    private personalSession: PendingPersonalSessionStorageService,
    @Inject(Injector) private injector: Injector,
  ) {}

  get printMode(): 'off' | 'on' | 'on-with-ids' {
    if (this.pagingMode === 'view-all') return 'on';
    if (this.pagingMode === 'print-ids') return 'on-with-ids';
    return 'off';
  }

  get interactivePlayerReady(): boolean {
    return !!this.definitionContent && !!this.playerSessionId && this.printMode === 'off';
  }

  get visibleUnitMetadata(): FilePreviewVomdData['unitProfiles'] {
    if (!this.reviewMode) return this.unitMetadata;
    return this.unitMetadata.filter((entry) => {
      if (
        this.reviewTranscripts.some(
          (text) =>
            text.id === entry.id && text.label === entry.label && text.value === entry.value,
        )
      )
        return false;
      if (!this.hideReviewDeveloperNames) return true;
      const normalize = (value: string) =>
        value
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[^a-z]/g, '');
      const id = normalize(entry.id);
      const label = normalize(entry.label);
      return (
        !['iqbauthor', 'author', 'developer', 'creator'].includes(id) &&
        !/^(aufgaben)?(entwickler(in(nen)?)?|autor(in(nen)?)?|author|developer)(name|kurzel)?$/.test(
          label,
        )
      );
    });
  }

  get visibleCodingSchemeAsText(): ReviewCodingAsText[] {
    let visibleCodings =
      !this.reviewMode && this.showAllCodingVariables
        ? this.availableCodingSchemeAsText
        : this.availableCodingSchemeAsText.filter((coding) =>
            this.isRelevantCodingVariable(coding),
          );
    if (this.reviewMode) {
      visibleCodings.sort((left, right) =>
        left.id.localeCompare(right.id, 'de', { numeric: true }),
      );
    }
    if (this.reviewCodingMode === 'COMPACT') {
      const interactive = this.interactivePlayerReady;
      visibleCodings = visibleCodings.map((coding) =>
        compactReviewCoding(
          coding,
          interactive && this.reviewSolution.availableVariableIds.has(coding.id),
        ),
      );
    }
    const filter = this.codingFilterText.trim();
    if (!filter) return visibleCodings;
    const normalize = (text: string) =>
      (this.reviewMode ? text.replace(/\s+/g, ' ') : text).toLowerCase();
    const term = normalize(filter);
    const instructionField = this.reviewMode ? 'instructionSearchText' : 'manualInstructionText';
    return visibleCodings.filter((coding) => {
      const searchableText = [
        coding.id,
        coding.label,
        coding.showSolution ? this.solutionReference : undefined,
        coding.manualInstructionText && coding[instructionField],
        ...coding.codes.flatMap((code) => [
          code.id,
          code.label,
          code.description,
          code.manualInstructionText && code[instructionField],
          code.instructionReference,
          ...(this.reviewMode ? code.ruleSetDescriptions : []),
        ]),
      ]
        .filter(Boolean)
        .join(' ');
      return normalize(searchableText).includes(term);
    });
  }

  get hiddenCodingVariableCount(): number {
    return this.availableCodingSchemeAsText.filter(
      (coding) => !this.isRelevantCodingVariable(coding),
    ).length;
  }

  get unitDisplayName(): string {
    return this.unit ? (this.reviewMode ? unitLabel(this.unit) : this.unit.name) : '';
  }

  private get availableCodingSchemeAsText(): ReviewCodingAsText[] {
    const raw = this.codingSchemeAsText || [];
    const active = this.reviewMode ? this.activeReviewCoding : undefined;
    const codings = active ? raw.map((coding) => (coding.id === active.id ? active : coding)) : raw;
    const hideAudioVideoVariables = this.reviewMode || !this.showAudioVideoCodingVariables;
    return hideAudioVideoVariables
      ? codings.filter((coding) => !this.isAudioVideoCodingVariable(coding))
      : codings;
  }

  get resolvedPanelMode(): 'split' | 'overlay' {
    return this.isNarrowLayout ? 'overlay' : this.panelMode;
  }

  ngOnInit() {
    this.authSubscription = this.auth.currentUser$.subscribe(() => {
      const identity = this.personalSession.resolveIdentityFromToken(this.auth.getToken());
      if (identity !== this.commentIdentity) {
        this.commentDrafts.clear();
        this.reviewItemId = '';
        this.historicalCommentItemId = '';
        this.manualReviewItemSelection = false;
        this.commentIdentity = identity;
        this.commentSessionToken += 1;
        this.loadCommentItems();
        this.syncReviewPage();
        this.changeDetector.markForCheck();
      }
    });
    this.apId = this.apId || this.route.snapshot.paramMap.get('apId') || '';
    this.unitId = this.unitId || this.route.snapshot.paramMap.get('unitId') || '';

    this.onWindowResize();
    window.addEventListener('resize', this.resizeHandler);
    window.addEventListener('message', this.messageHandler);

    this.initialized = true;
    if (this.featureConfigOverride) {
      this.applyFeatureConfig(this.featureConfigOverride);
    } else {
      this.loadFeatureConfig();
    }
    this.loadUnit();
  }

  ngOnChanges(changes: SimpleChanges) {
    if (!this.initialized) return;

    if (changes['featureConfigOverride'] || changes['reviewMode'] || changes['bookletId']) {
      if (this.featureConfigOverride) {
        this.featureConfigRequest?.unsubscribe();
        this.featureConfigRequest = null;
        this.applyFeatureConfig(this.featureConfigOverride);
      } else this.loadFeatureConfig();
    }

    if (changes['apId'] || changes['unitId']) {
      this.loadUnit();
      return;
    }

    if (changes['reviewMode'] || changes['bookletId']) this.loadReviewTranscripts();
    if (changes['reviewMode'] && this.playerSessionId && this.printMode !== 'off') {
      this.applyPrintModeLayout();
    }
  }

  private loadFeatureConfig() {
    this.featureConfigRequest?.unsubscribe();
    this.featureConfigRequest = this.api.getApStartPage(this.apId).subscribe((data) => {
      this.applyFeatureConfig(data?.featureConfig || {});
    });
  }

  private applyFeatureConfig(featureConfig: FeatureConfig) {
    this.showMetadata = this.reviewMode
      ? featureConfig.hideReviewMetadata !== true
      : !!featureConfig.showMetadata;
    this.reviewCodingMode = this.reviewMode ? (featureConfig.reviewCodingMode ?? 'FULL') : 'FULL';
    this.showCodingScheme = this.reviewMode
      ? this.reviewCodingMode !== 'NONE'
      : !!featureConfig.showCodingScheme;
    if (!this.showCodingScheme) this.reviewCodingVisible = false;
    this.showRichText = !this.reviewMode && !!featureConfig.showRichText;
    this.showMetadataToggle = this.showMetadata || this.showCodingScheme || this.showRichText;

    const commentTargets = Array.isArray(featureConfig.commentTargets)
      ? featureConfig.commentTargets
      : [];
    this.showCommentBtn = !!(featureConfig.enableCommenting && commentTargets.includes('UNIT'));
    this.showItemCommentBtn = !!(
      this.reviewMode &&
      featureConfig.enableCommenting &&
      commentTargets.includes('ITEM')
    );
    this.showCodingCommentBtn = !!(
      this.reviewMode &&
      featureConfig.enableCommenting &&
      commentTargets.includes('CODING')
    );
    this.showBookletCommentBtn = !!(
      this.reviewMode &&
      this.bookletId &&
      featureConfig.enableCommenting &&
      commentTargets.includes('BOOKLET')
    );
    if (!this.commentScopeOptions.some((scope) => scope.value === this.commentScope)) {
      this.commentScope = this.commentScopeOptions[0]?.value || 'unit';
    }
    this.showDownloadBtn = !!featureConfig.allowUnitDownload;
    this.showAudioVideoCodingVariables = featureConfig.showAudioVideoCodingVariables !== false;
    this.hideReviewDeveloperNames = featureConfig.hideReviewDeveloperNames === true;

    if (this.reviewMode) this.activeTab = 'comments';
    else if (this.showMetadata) this.activeTab = 'metadata';
    else if (this.showCodingScheme) this.activeTab = 'coding';
    else if (this.showRichText) this.activeTab = 'richtext';
    if (!this.showMetadataToggle) this.panelVisible = false;
    this.loadCommentItems();
    this.rebuildReviewNavigation();
  }

  private resetCommentItems() {
    this.commentItemsLoadToken += 1;
    this.commentItemsRequest?.unsubscribe();
    this.commentItemsRequest = null;
    this.commentItemsLoading = false;
    this.commentItemsError = '';
    this.codingCommentsAvailable = false;
    this.additionalCommentItems = [];
  }

  loadCommentItems() {
    this.resetCommentItems();
    if (
      (!this.showItemCommentBtn && !this.showCodingCommentBtn) ||
      !this.unit ||
      this.unit.id !== this.unitId
    )
      return;
    const token = this.commentItemsLoadToken;
    const unitId = this.unitId;
    this.commentItemsLoading = true;
    this.commentItemsRequest = this.api.getUnitCommentAvailability(this.apId, unitId).subscribe({
      next: ({ codingCommentsAvailable, additionalItems }) => {
        if (token !== this.commentItemsLoadToken) return;
        this.codingCommentsAvailable = codingCommentsAvailable;
        this.additionalCommentItems = additionalItems ?? [];
        this.commentItemsLoading = false;
        this.changeDetector.markForCheck();
      },
      error: () => {
        if (token !== this.commentItemsLoadToken) return;
        this.commentItemsLoading = false;
        this.commentItemsError = 'Items für die Kommentierung konnten nicht geladen werden.';
        this.changeDetector.markForCheck();
      },
    });
  }

  private loadUnit() {
    this.stopReviewPanelResize();
    this.reviewCommentEditor = null;
    if (!this.apId || !this.unitId) return;
    const requestToken = ++this.unitLoadToken;
    this.unitRequest?.unsubscribe();
    this.metadataRequest?.unsubscribe();
    this.resetCommentItems();
    this.unitAbortController?.abort();
    this.unitAbortController = new AbortController();
    this.stopAutoResize();
    this.unit = null;
    this.playerSrcDoc = null;
    this.useLegacyDropListIds = false;
    this.playerFrameReady = false;
    this.widgetSession.release();
    this.playerSessionId = null;
    this.playerPageIds = [];
    this.definitionHasSingleScrollPage = false;
    this.currentPlayerPageId = '0';
    this.reviewCodingTargets = [];
    this.reviewItemTargets.clear();
    this.reviewItems = [];
    this.reviewPageItems = [];
    this.reviewItemId = '';
    this.historicalCommentItemId = '';
    this.activeReviewCoding = undefined;
    this.manualReviewItemSelection = false;
    this.personalResponseSession = false;
    this.currentPage = 1;
    this.totalPages = 1;
    this.definitionContent = null;
    this.unitMetadata = [];
    this.metadataLoading = false;
    this.metadataError = '';
    this.codingSchemeAsText = null;
    this.codingSchemeLoading = false;
    this.codingSchemeError = '';
    this.codingVariables = [];
    this.solutionVisible = false;
    this.responseData = {};
    this.responseDataTimes = {};
    this.retiringResponseSource = null;
    this.responseChangedAt = null;
    this.solutionRequestError = '';
    this.reviewSolution = deriveReviewSolution([], [], () => undefined);
    this.clearPlayerRefresh();
    this.codingFilterText = '';
    this.showAllCodingVariables = false;
    this.loadReviewTranscripts();
    this.unitRequest = this.api.getViewUnit(this.apId, this.unitId).subscribe((u) => {
      if (requestToken !== this.unitLoadToken) return;
      this.unit = u;
      const labels = new Map(
        (u.items || []).map((item) => [
          item.id,
          typeof item.name === 'string' ? item.name.trim() : '',
        ]),
      );
      // Older unit responses only supply AP-index items.
      const items: ReviewNavigationItem[] = u.navigationItems ?? u.items ?? [];
      this.reviewItems = items
        .map((item) => {
          const label = labels.get(item.id);
          return { ...item, label: label && label !== item.id ? `${label} (${item.id})` : item.id };
        })
        .sort((left, right) => left.id.localeCompare(right.id, undefined, { numeric: true }));
      this.syncReviewPage();
      this.loadCommentItems();
      this.breadcrumbs = [
        { label: 'Content Hub', route: ['/'] },
        { label: 'AP', route: ['/view', this.apId] },
        { label: u.name },
      ];

      u.dependencies = (u.dependencies || []).map((d) => ({
        ...d,
        downloadUrl: this.api.appendAuthToken(d.downloadUrl),
      }));

      this.currentPage = 1;
      this.totalPages = 1;
      this.playerFrameReady = false;
      this.definitionContent = null;

      const signal = this.unitAbortController?.signal;
      this.loadPlayerSource(u.dependencies || [], requestToken, signal);
      this.loadDefinitionSource(u.dependencies || [], requestToken, signal);
      this.loadMetadataSource(u.dependencies || [], requestToken);
      this.loadCodingSchemeSource(u, requestToken, signal);
    });
  }

  ngOnDestroy() {
    this.widgetSession.release();
    this.authSubscription?.unsubscribe();
    this.commentDrafts.clear();
    this.resetCommentItems();
    this.unitLoadToken += 1;
    this.retiringResponseSource = null;
    this.featureConfigRequest?.unsubscribe();
    this.unitRequest?.unsubscribe();
    this.metadataRequest?.unsubscribe();
    this.transcriptsRequest?.unsubscribe();
    this.unitAbortController?.abort();
    this.clearPlayerRefresh();
    this.stopReviewPanelResize();
    window.removeEventListener('resize', this.resizeHandler);
    window.removeEventListener('message', this.messageHandler);
    this.stopAutoResize();
  }

  onPlayerLoaded() {
    if (!this.unit || !this.playerFrame?.nativeElement?.contentWindow) return;
    this.observePlayerInputs();
    this.startPlayerIfReady();
  }

  onPagingModeChange() {
    const src = this.playerSrcDoc;
    if (!src) return;
    this.clearPlayerRefresh();
    const frameWindow = this.playerFrame?.nativeElement?.contentWindow;
    // ASPECT flushes its last response on unload. Retain this exact source/session
    // while the replacement frame starts, without accepting synthetic solution data.
    this.retiringResponseSource =
      this.personalResponseSession && frameWindow && this.playerSessionId
        ? { window: frameWindow, sessionId: this.playerSessionId }
        : null;
    if (this.printMode !== 'off') this.solutionVisible = false;
    this.playerFrameReady = false;
    this.widgetSession.release();
    this.playerSessionId = null;
    if (!this.reviewMode) this.initializePageNavigation();
    this.playerSrcDoc = null;
    this.changeDetector.markForCheck();
    this.playerRefreshTimer = setTimeout(() => {
      this.playerRefreshTimer = null;
      this.playerSrcDoc = src;
      this.changeDetector.markForCheck();
    }, 50);
  }

  toggleSolution() {
    if (!this.reviewMode || !this.interactivePlayerReady || this.solutionRequestPending) return;
    if (this.showCodingScheme) {
      this.reviewCodingVisible = true;
      this.reviewPanelCollapsed = false;
      this.keepReviewCommentEditorVisible();
      this.revealReviewCoding();
    }
    this.changeDetector.markForCheck();
    this.solutionRequestError = '';
    if (!this.solutionVisible && this.reviewSolution.prefill.status !== 'available') {
      if (this.reviewCodingMode !== 'FULL') {
        this.solutionRequestError =
          'Für diese Aufgabe ist keine eindeutige Musterlösung verfügbar.';
      }
      return;
    }
    if (!this.solutionVisible) {
      // Material choice controls commit their form value on blur. Moving focus
      // into the parent document does not consistently blur them in every browser.
      (this.playerInputDocument?.activeElement as HTMLElement | null)?.blur?.();
    }
    if (!this.solutionVisible && this.responseChangedAt !== null) {
      // Input reports are debounced by the player. Keep the original frame until
      // it acknowledges the last interaction, including browsers without unload reports.
      this.solutionRequestPending = true;
      this.solutionRequestTimer = setTimeout(() => {
        this.cancelSolutionRequest();
        this.solutionRequestError =
          'Der aktuelle Antwortstand wurde noch nicht vom Player gemeldet. Bitte erneut versuchen.';
        this.changeDetector.markForCheck();
      }, 2500);
      return;
    }
    this.applySolutionToggle();
  }

  private applySolutionToggle() {
    this.solutionVisible = !this.solutionVisible;
    this.onPagingModeChange();
  }

  private clearPlayerRefresh() {
    this.cancelSolutionRequest();
    this.stopObservingPlayerInputs();
    this.resetReviewPrintOverflow();
    if (this.playerRefreshTimer) clearTimeout(this.playerRefreshTimer);
    this.playerRefreshTimer = null;
  }

  private cancelSolutionRequest() {
    if (this.solutionRequestTimer) clearTimeout(this.solutionRequestTimer);
    this.solutionRequestTimer = null;
    this.solutionRequestPending = false;
  }

  pauseReviewPlayerMedia() {
    this.playerInputDocument
      ?.querySelectorAll<HTMLMediaElement>('audio, video')
      .forEach((media) => {
        if (!media.paused) media.pause();
      });
  }

  private observePlayerInputs() {
    this.stopObservingPlayerInputs();
    if (!this.reviewMode) return;
    const doc = this.playerFrame?.nativeElement?.contentDocument;
    if (!doc) return;
    this.playerInputDocument = doc;
    doc.addEventListener('play', this.playerMediaPlayHandler, true);
    if (this.reviewPlayerPreview?.tooSmall()) this.pauseReviewPlayerMedia();
    doc.addEventListener('input', this.playerInputHandler, true);
    doc.addEventListener('click', this.playerControlHandler, true);
    doc.addEventListener('keydown', this.playerControlHandler, true);
    doc.addEventListener('pointerdown', this.playerDragStartHandler, true);
    doc.addEventListener('pointerup', this.playerDragEndHandler, true);
    doc.addEventListener('pointercancel', this.playerDragCancelHandler, true);
    doc.addEventListener('drop', this.playerInputHandler, true);
  }

  private stopObservingPlayerInputs() {
    this.playerInputDocument?.removeEventListener('play', this.playerMediaPlayHandler, true);
    this.playerInputDocument?.removeEventListener('input', this.playerInputHandler, true);
    this.playerInputDocument?.removeEventListener('click', this.playerControlHandler, true);
    this.playerInputDocument?.removeEventListener('keydown', this.playerControlHandler, true);
    this.playerInputDocument?.removeEventListener('pointerdown', this.playerDragStartHandler, true);
    this.playerInputDocument?.removeEventListener('pointerup', this.playerDragEndHandler, true);
    this.playerInputDocument?.removeEventListener(
      'pointercancel',
      this.playerDragCancelHandler,
      true,
    );
    this.playerInputDocument?.removeEventListener('drop', this.playerInputHandler, true);
    this.playerDragStart = null;
    this.playerInputDocument = null;
  }

  private onPlayerMessage(event: MessageEvent) {
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    const retiringSource = this.retiringResponseSource;
    if (
      retiringSource &&
      event.source === retiringSource.window &&
      msg.sessionId === retiringSource.sessionId
    ) {
      if (msg.type === 'vopStateChangedNotification') this.captureResponseData(msg);
      return;
    }
    const frameWindow = this.playerFrame?.nativeElement?.contentWindow;
    if (!frameWindow || event.source !== frameWindow) return;

    if (msg.sessionId !== undefined && msg.sessionId !== this.playerSessionId) return;

    switch (msg.type) {
      case 'vopReadyNotification': {
        const useLegacyDropListIds = usesLegacyAspectDropListIds(msg.metadata);
        if (this.useLegacyDropListIds !== useLegacyDropListIds) {
          this.useLegacyDropListIds = useLegacyDropListIds;
          this.updateReviewSolution();
          this.changeDetector.markForCheck();
        }
        this.observePlayerInputs();
        this.playerFrameReady = true;
        this.startPlayerIfReady();
        break;
      }
      case 'vopStateChangedNotification': {
        if (
          this.reviewMode &&
          this.playerSessionId &&
          msg.sessionId === this.playerSessionId &&
          !this.solutionVisible &&
          this.printMode === 'off'
        ) {
          this.captureResponseData(msg);
          if (
            this.responseChangedAt !== null &&
            typeof msg.unitState?.dataParts?.elementCodes === 'string' &&
            this.playerMessageTime(msg.timeStamp) >= this.responseChangedAt
          ) {
            this.responseChangedAt = null;
            if (this.solutionRequestPending) this.applySolutionToggle();
          }
        }
        const pages = msg.playerState?.validPages;
        if (pages && typeof pages === 'object') {
          // Verona 6 uses ordered { id, label } entries; older players use a map.
          this.playerPageIds = Array.isArray(pages)
            ? pages
                .map((page: any) => page?.id ?? page)
                .filter(
                  (id: unknown): id is string | number =>
                    typeof id === 'string' || (typeof id === 'number' && Number.isFinite(id)),
                )
            : Object.keys(pages);
          this.totalPages = this.playerPageIds.length;
        }
        this.updateCurrentPage(msg.playerState?.currentPage);
        break;
      }

      case 'vopPageNavigationCommand': {
        this.updateCurrentPage(msg.target);
        break;
      }

      case 'vopResizeNotification': {
        if (typeof msg.height === 'number') {
          this.playerHeight = `${msg.height}px`;
        }
        break;
      }
      default:
        return;
    }
    this.changeDetector.markForCheck();
  }

  private captureResponseData(msg: Record<string, any>) {
    const dataParts = msg['unitState']?.dataParts;
    if (!dataParts || typeof dataParts !== 'object' || Array.isArray(dataParts)) return;
    const time = this.playerMessageTime(msg['timeStamp']);
    for (const [key, value] of Object.entries(dataParts)) {
      if (typeof value !== 'string') continue;
      if (Number.isFinite(time) && time < (this.responseDataTimes[key] ?? -Infinity)) continue;
      this.responseData[key] = value;
      if (Number.isFinite(time)) this.responseDataTimes[key] = time;
    }
  }

  private playerMessageTime(value: unknown): number {
    return typeof value === 'number'
      ? Number.isFinite(value)
        ? value
        : Number.NaN
      : Date.parse(String(value));
  }

  private updateCurrentPage(id: unknown) {
    const previousId = this.currentPlayerPageId;
    const index = this.playerPageIds.findIndex((pageId) => String(pageId) === String(id));
    if (index >= 0) {
      this.currentPage = index + 1;
      this.currentPlayerPageId = String(id);
    } else if (
      !this.playerPageIds.length &&
      typeof id === 'number' &&
      Number.isInteger(id) &&
      id >= 0
    ) {
      this.currentPage = this.clampPage(id + 1);
      this.currentPlayerPageId = String(id);
    } else {
      const currentIndex = this.playerPageIds.findIndex(
        (pageId) => String(pageId) === this.currentPlayerPageId,
      );
      this.currentPage = currentIndex >= 0 ? currentIndex + 1 : this.clampPage(this.currentPage);
      const pageId = this.playerPageIds[this.currentPage - 1];
      if (pageId !== undefined) this.currentPlayerPageId = String(pageId);
    }
    // Response-only reports and repeated page reports must preserve an explicit
    // comment selection. Only a change of the actual player page follows the task.
    if (this.currentPlayerPageId !== previousId) {
      this.syncReviewPage(true);
    }
  }

  private sendToPlayer(msg: any) {
    this.widgetSession.postMessage(this.playerFrame?.nativeElement?.contentWindow, msg);
  }

  navigateToPage(page: number) {
    if (this.pagingMode !== 'buttons') return;
    if (!this.playerSessionId) return;

    const target = Math.trunc(page);
    if (!Number.isFinite(target) || target < 1 || target > this.totalPages) return;

    this.currentPage = target;
    const targetId = String(this.playerPageIds[target - 1] ?? target - 1);
    if (targetId !== this.currentPlayerPageId) {
      this.currentPlayerPageId = targetId;
      this.syncReviewPage(true);
    }
    this.sendToPlayer({
      type: 'vopPageNavigationCommand',
      sessionId: this.playerSessionId,
      target: this.playerPageIds[target - 1] ?? String(target - 1),
    });
  }

  togglePanel() {
    if (!this.showMetadataToggle) return;
    this.panelVisible = !this.panelVisible;
  }

  toggleReviewHeight() {
    this.fillReviewHeight = !this.fillReviewHeight;
  }

  toggleReviewPanel() {
    this.stopReviewPanelResize();
    this.reviewPanelCollapsed = !this.reviewPanelCollapsed;
    if (!this.reviewPanelCollapsed) this.revealReviewCoding();
  }

  rememberReviewCommentEditor(event: FocusEvent) {
    if (this.reviewMode && event.target instanceof HTMLTextAreaElement) {
      this.reviewCommentEditor = event.target;
    }
  }

  toggleReviewCoding() {
    if (!this.showCodingScheme) return;
    this.reviewCodingVisible = !this.reviewCodingVisible;
    this.stopReviewPanelResize();
    if (this.reviewCodingVisible) {
      this.keepReviewCommentEditorVisible();
      this.revealReviewCoding();
    }
  }

  private rebuildReviewNavigation() {
    this.reviewCodingTargets = [];
    this.reviewItemTargets.clear();
    const definition = this.definitionContent;
    if (!this.reviewMode || !definition) return;
    const codings = this.codingSchemeAsText || [];
    const resolver = new ReviewNavigationResolver(
      this.codingVariables,
      codings.map((coding) => coding.id),
      (identifier, kind) => this.voud.resolvePlayerTargetLocation(definition, identifier, kind),
    );
    const codingsById = new Map(
      codings
        .filter((coding) => !this.isAudioVideoCodingVariable(coding))
        .map((coding) => [coding.id, coding]),
    );
    codings.forEach((coding, index) => {
      if (!codingsById.has(coding.id) || !this.isRelevantCodingVariable(coding)) return;
      const target = resolver.forVariable(index);
      if (target) this.reviewCodingTargets.push({ locations: target.locations, coding });
    });
    for (const item of this.reviewItems) {
      const target = resolver.forItem(item, [item.id, ...(item.fallbackIds || [])]);
      if (!target) continue;
      let coding = target.codingId ? codingsById.get(target.codingId) : undefined;
      const source = target.sourceCodingId ? codingsById.get(target.sourceCodingId) : undefined;
      if (coding && source) {
        // Apply the Item Explorer's inheritance to this item only. Two items
        // referring to the same aggregate can point to different source instructions.
        coding = {
          ...coding,
          manualInstructionText: coding.manualInstructionText || source.manualInstructionText,
          instructionSearchText: coding.instructionSearchText ?? source.instructionSearchText,
          instructionKey: coding.instructionKey || source.instructionKey,
          codes: coding.codes.length ? coding.codes : source.codes,
        };
      }
      this.reviewItemTargets.set(item.id, {
        locations: target.locations,
        directLocation: target.directLocation,
        coding: coding && this.isRelevantCodingVariable(coding) ? coding : undefined,
      });
    }
    this.syncReviewPage();
  }

  private syncReviewPage(pageChanged = false) {
    if (!this.reviewMode) return;
    if (pageChanged) this.historicalCommentItemId = '';
    if (!this.definitionContent) {
      const definitionPending = this.unit?.dependencies?.some(isUnitDefinition);
      // The earlier review also allowed item comments on tasks with no player definition.
      if (!definitionPending && !this.manualReviewItemSelection)
        this.reviewItemId = this.reviewItems[0]?.id ?? '';
      return;
    }

    const onPage = (location: PlayerTargetLocation) =>
      location.scrollPageIndex !== undefined &&
      String(location.scrollPageIndex) === this.currentPlayerPageId;
    const scrollItems = this.reviewItems.filter(({ id }) => {
      const target = this.reviewItemTargets.get(id);
      return target?.directLocation
        ? onPage(target.directLocation)
        : target?.locations.some(onPage);
    });
    const permanentItems = this.reviewItems.filter(({ id }) => {
      const target = this.reviewItemTargets.get(id);
      return (
        target?.directLocation?.isAlwaysVisiblePage ??
        (target?.locations.length &&
          target.locations.every((location) => location.isAlwaysVisiblePage))
      );
    });
    const items = scrollItems.length ? scrollItems : permanentItems;
    this.reviewPageItems = items;

    if (
      pageChanged &&
      !items.some(({ id }) => id === this.reviewItemId) &&
      !permanentItems.some(({ id }) => id === this.reviewItemId)
    ) {
      this.manualReviewItemSelection = false;
    }
    if (this.manualReviewItemSelection) {
      const selected = permanentItems.find(({ id }) => id === this.reviewItemId);
      if (selected && items.length > 1 && !items.includes(selected))
        this.reviewPageItems = [...items, selected];
    } else {
      const soleItem =
        this.definitionHasSingleScrollPage && this.reviewItems.length === 1
          ? this.reviewItems[0]
          : undefined;
      const legacyItem =
        soleItem && !this.reviewItemTargets.get(soleItem.id)?.locations.length
          ? soleItem
          : undefined;
      this.reviewItemId =
        items.length === 1 ? items[0].id : items.length === 0 ? (legacyItem?.id ?? '') : '';
    }

    if (this.reviewItemId || items.length) {
      this.setActiveReviewCoding(this.reviewItemTargets.get(this.reviewItemId)?.coding);
      return;
    }
    const pageCoding = this.reviewCodingTargets.find((target) => target.locations.some(onPage));
    this.setActiveReviewCoding(pageCoding?.coding);
  }

  private setActiveReviewCoding(coding?: ReviewCodingAsText) {
    if (!this.reviewMode || this.activeReviewCoding === coding) return;
    this.activeReviewCoding = coding;
    if (coding && !this.visibleCodingSchemeAsText.some((visible) => visible.id === coding.id))
      this.codingFilterText = '';
    this.revealReviewCoding();
  }

  private revealReviewCoding() {
    if (!this.reviewMode || !this.reviewCodingVisible || this.reviewPanelCollapsed) return;
    const unitLoadToken = this.unitLoadToken;
    afterNextRender(
      {
        write: () => {
          if (unitLoadToken !== this.unitLoadToken) return;
          const content = this.reviewCodingContent?.nativeElement;
          const coding = Array.from(
            content?.querySelectorAll<HTMLElement>('[data-coding-id]') || [],
          ).find((element) => element.dataset['codingId'] === this.activeReviewCodingId);
          if (content && coding) {
            // Scroll only the coding pane, keeping the comment editor and viewport in place.
            content.scrollTop +=
              coding.getBoundingClientRect().top - content.getBoundingClientRect().top;
          }
        },
      },
      { injector: this.injector },
    );
  }

  private keepReviewCommentEditorVisible() {
    const unitLoadToken = this.unitLoadToken;
    // Expanding coding reduces the comment scroll area. Wait for its final size
    // before revealing the current editor, without moving focus or recreating it.
    afterNextRender(
      {
        write: () => {
          if (
            unitLoadToken !== this.unitLoadToken ||
            !this.reviewMode ||
            !this.reviewCodingVisible ||
            this.reviewPanelCollapsed ||
            this.activeTab !== 'comments'
          )
            return;
          const content = this.reviewPanelScrollContent?.nativeElement;
          if (!content) return;
          const editor =
            this.reviewCommentEditor && content.contains(this.reviewCommentEditor)
              ? this.reviewCommentEditor
              : content.querySelector<HTMLTextAreaElement>('.new-comment-form textarea');
          editor?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        },
      },
      { injector: this.injector },
    );
  }

  startReviewPanelResize(event: PointerEvent, axis: 'width' | 'height' = 'width') {
    if (!this.reviewMode || event.button !== 0 || event.isPrimary === false) return;
    const handle = event.currentTarget as HTMLElement;
    this.stopReviewPanelResize();
    if (axis === 'height') {
      // Only the two scrollable areas share the space left by the tabs and handle.
      const coding = handle.previousElementSibling;
      const comments = this.reviewPanelScrollContent?.nativeElement;
      if (!coding || !comments) return;
      const available = coding.clientHeight + comments.clientHeight;
      if (!available) return;
      const start = this.reviewCodingShare;
      const startY = event.clientY;
      this.applyPanelResize = (move) => {
        this.setCodingShare(start + ((move.clientY - startY) * 100) / available);
      };
    } else {
      const start = this.displayedPanelWidth(handle);
      const startX = event.clientX;
      this.applyPanelResize = (move) => {
        this.reviewPanelWidth = this.clampReviewPanelWidth(start + startX - move.clientX);
      };
    }
    event.preventDefault();
    handle.focus({ preventScroll: true });
    this.panelResizePointerId = event.pointerId;
    this.panelResizeHandle = handle;
    handle.addEventListener('lostpointercapture', this.panelResizeEndHandler);
    handle.setPointerCapture?.(event.pointerId);
    window.addEventListener('pointermove', this.panelResizeMoveHandler, true);
    window.addEventListener('pointerup', this.panelResizeEndHandler, true);
    window.addEventListener('pointercancel', this.panelResizeEndHandler, true);
    window.addEventListener('blur', this.panelResizeBlurHandler);
  }

  resizeReviewPanelWithKeyboard(event: KeyboardEvent) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const delta = event.key === 'ArrowLeft' ? 24 : -24;
    const width = this.displayedPanelWidth(event.currentTarget as HTMLElement);
    this.reviewPanelWidth = this.clampReviewPanelWidth(width + delta);
  }

  private displayedPanelWidth(handle: HTMLElement): number {
    // The grid may cap the requested width to preserve the player scale.
    return handle.parentElement?.offsetWidth || this.reviewPanelWidth;
  }

  resizeReviewCodingWithKeyboard(event: KeyboardEvent) {
    switch (event.key) {
      case 'ArrowUp':
        this.setCodingShare(this.reviewCodingShare - 5);
        break;
      case 'ArrowDown':
        this.setCodingShare(this.reviewCodingShare + 5);
        break;
      case 'Home':
        this.setCodingShare(this.minCodingShare);
        break;
      case 'End':
        this.setCodingShare(this.maxCodingShare);
        break;
      case 'Enter':
        this.setCodingShare(50);
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  private setCodingShare(share: number) {
    this.reviewCodingShare = Math.max(
      this.minCodingShare,
      Math.min(this.maxCodingShare, Math.round(share)),
    );
  }

  closeOverlayPanel() {
    if (this.resolvedPanelMode === 'overlay') {
      this.panelVisible = false;
    }
  }

  downloadUnit() {
    const url = `/api/ap/${this.apId}/files?unitId=${this.unitId}&format=zip`;
    window.open(this.api.appendAuthToken(url), '_blank');
  }

  private loadPlayerSource(dependencies: any[], token: number, signal?: AbortSignal) {
    const playerDep = dependencies.find((d: any) => {
      const type = String(d?.type || '').toLowerCase();
      return type === 'player';
    });

    if (!playerDep?.downloadUrl) {
      this.playerSrcDoc = null;
      return;
    }

    fetch(playerDep.downloadUrl, { signal })
      .then((res) => res.text())
      .then((html) => {
        if (token !== this.unitLoadToken) return;
        this.playerSrcDoc = this.sanitizer.bypassSecurityTrustHtml(rewriteGeoGebraAssetUrls(html));
        this.changeDetector.markForCheck();
      })
      .catch(() => {
        if (token !== this.unitLoadToken) return;
        this.playerSrcDoc = null;
        this.changeDetector.markForCheck();
      });
  }

  private loadDefinitionSource(dependencies: any[], token: number, signal?: AbortSignal) {
    const definitionDep = dependencies.find(isUnitDefinition);

    if (!definitionDep?.downloadUrl) {
      this.definitionContent = null;
      return;
    }

    fetch(definitionDep.downloadUrl, { signal })
      .then((res) => res.text())
      .then((definition) => {
        if (token !== this.unitLoadToken) return;
        this.definitionContent = definition;
        this.updateReviewSolution();
        this.initializePageNavigation();
        this.startPlayerIfReady();
        this.changeDetector.markForCheck();
      })
      .catch(() => {
        if (token !== this.unitLoadToken) return;
        this.definitionContent = null;
      });
  }

  private loadReviewTranscripts() {
    this.transcriptsRequest?.unsubscribe();
    this.reviewTranscripts = [];
    this.reviewTranscriptError = '';
    if (this.activeTab === 'transcripts') this.activeTab = 'comments';
    if (!this.reviewMode || !this.bookletId || !this.apId || !this.unitId) return;
    this.transcriptsRequest = this.api
      .getReviewTranscripts(this.apId, this.bookletId, this.unitId)
      .subscribe({
        next: (transcripts) => {
          this.reviewTranscripts = transcripts;
          this.changeDetector.markForCheck();
        },
        error: () => {
          this.reviewTranscriptError = 'Hörtranskripte konnten nicht geladen werden.';
          this.changeDetector.markForCheck();
        },
      });
  }

  private loadMetadataSource(dependencies: any[], token: number) {
    const metadataDep = dependencies.find(
      (dependency: any) => String(dependency?.type || '').toLowerCase() === 'metadata',
    );
    if (!metadataDep?.fileId) return;

    this.metadataLoading = true;
    this.metadataRequest = this.api
      .getFilePreview(this.apId, metadataDep.fileId, this.unitId)
      .subscribe({
        next: (preview) => {
          if (token !== this.unitLoadToken) return;
          const structuredData = preview.structuredData;
          if (structuredData?.type !== 'vomd') {
            this.metadataError = 'Die referenzierte Metadatendatei ist keine gültige VOMD-Datei.';
            this.metadataLoading = false;
            return;
          }
          this.unitMetadata = structuredData.unitProfiles || [];
          this.metadataError = '';
          this.metadataLoading = false;
        },
        error: () => {
          if (token !== this.unitLoadToken) return;
          this.metadataLoading = false;
          this.metadataError = 'Aufgabenmetadaten konnten nicht geladen werden.';
        },
      });
  }

  private loadCodingSchemeSource(unit: UnitViewData, token: number, signal?: AbortSignal) {
    if (unit.codingScheme) {
      this.applyCodingScheme(unit.codingScheme, token);
      return;
    }

    const codingDep = (unit.dependencies || []).find((dependency) => {
      const type = String(dependency?.type || '').toLowerCase();
      return type === 'coding_scheme' || type === 'codingscheme' || type === 'coding';
    });
    if (!codingDep?.downloadUrl) return;

    this.codingSchemeLoading = true;
    fetch(codingDep.downloadUrl, { signal })
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.text();
      })
      .then((content) => {
        if (token !== this.unitLoadToken) return;
        this.applyCodingScheme(content, token);
      })
      .catch(() => {
        if (token !== this.unitLoadToken) return;
        this.codingSchemeLoading = false;
        this.codingSchemeError = 'Kodierung konnte nicht geladen werden.';
        this.changeDetector.markForCheck();
      });
  }

  private applyCodingScheme(rawCodingScheme: unknown, token: number) {
    if (token !== this.unitLoadToken) return;
    try {
      const codingScheme =
        typeof rawCodingScheme === 'string' ? JSON.parse(rawCodingScheme) : rawCodingScheme;
      const variableCodings = Array.isArray(codingScheme)
        ? codingScheme
        : Array.isArray((codingScheme as any)?.variableCodings)
          ? (codingScheme as any).variableCodings
          : [];
      const codingSchemeAsText = reviewCodingText(variableCodings);
      if (
        codingSchemeAsText.some((coding) => typeof coding.id !== 'string' || !coding.id.trim()) ||
        new Set(codingSchemeAsText.map((coding) => coding.id.toLowerCase())).size !==
          codingSchemeAsText.length
      ) {
        throw new Error('Coding variables require a non-empty ID');
      }
      this.codingSchemeAsText = codingSchemeAsText;
      this.codingVariables = variableCodings;
      this.updateReviewSolution();
      this.codingSchemeError = '';
    } catch {
      this.codingSchemeAsText = null;
      this.codingVariables = [];
      this.updateReviewSolution();
      this.codingSchemeError = 'Kodierung konnte nicht gelesen werden.';
    } finally {
      this.codingSchemeLoading = false;
      this.rebuildReviewNavigation();
      this.changeDetector.markForCheck();
    }
  }

  private updateReviewSolution() {
    const relevantVariables = this.codingVariables.filter((_, index) => {
      const coding = this.codingSchemeAsText?.[index];
      return (
        coding && !this.isAudioVideoCodingVariable(coding) && this.isRelevantCodingVariable(coding)
      );
    });
    this.reviewSolution = deriveReviewSolution(
      this.codingVariables,
      relevantVariables,
      (variable) => {
        if (!this.definitionContent) return undefined;
        for (const id of [variable.alias, variable.id]) {
          if (typeof id !== 'string' || !id.trim()) continue;
          const target = this.voud.resolvePlayerResponseTarget(
            this.definitionContent,
            id,
            this.useLegacyDropListIds,
          );
          // Only a cloze form connects an ASPECT toggle button to the restored answer.
          if (
            target &&
            (target.elementType.trim().toLowerCase() !== 'toggle-button' || target.isClozeToggle)
          ) {
            return target;
          }
        }
        return undefined;
      },
    );
  }

  private startPlayerIfReady() {
    if (!this.playerFrameReady || !this.definitionContent || !this.unit || this.playerSessionId)
      return;

    this.startSessionCounter += 1;
    this.playerSessionId = `review-${this.unitId}-${this.startSessionCounter}`;
    this.personalResponseSession =
      this.reviewMode && !this.solutionVisible && this.printMode === 'off';
    this.sendToPlayer({
      type: 'vopStartCommand',
      sessionId: this.playerSessionId,
      unitDefinition: this.definitionContent,
      unitState: {
        dataParts:
          this.solutionVisible && this.reviewSolution.prefill.status === 'available'
            ? mergePlayerSolutionIntoDataParts(
                {},
                this.reviewSolution.prefill.responses,
                this.reviewSolution.prefill.dropLists,
              )
            : { ...this.responseData },
      },
      playerConfig: {
        stateReportPolicy: 'none',
        startPage: this.currentPlayerPageId,
        pagingMode:
          this.pagingMode === 'view-all' || this.pagingMode === 'print-ids'
            ? 'concat-scroll'
            : this.pagingMode,
        printMode: this.printMode,
        logPolicy: 'disabled',
        directDownloadUrl: GEOGEBRA_PLAYER_RESOURCE_BASE,
        enabledNavigationTargets: ['next', 'previous', 'first', 'last', 'end'],
      },
    });

    this.applyPrintModeLayout();
  }

  private initializePageNavigation() {
    this.currentPage = 1;
    this.currentPlayerPageId = '0';
    this.playerPageIds = [];
    try {
      const pages = JSON.parse(this.definitionContent || '').pages;
      if (Array.isArray(pages)) {
        // ASPECT numbers scroll pages separately from always-visible pages.
        this.playerPageIds = pages
          .filter((page) => {
            const value = page?.alwaysVisible;
            return value !== true && value !== 1 && String(value).trim().toLowerCase() !== 'true';
          })
          .map((_, index) => String(index));
      }
    } catch {
      // Other players may use a different definition format and report their pages themselves.
    }
    this.totalPages = Math.max(1, this.playerPageIds.length);
    this.definitionHasSingleScrollPage = this.playerPageIds.length === 1;
    this.rebuildReviewNavigation();
  }

  private applyPrintModeLayout() {
    this.resetReviewPrintOverflow();
    if (this.printMode === 'off' || this.reviewMode) {
      this.playerHeight = '100%';
      this.stopAutoResize();
      const style = this.playerFrame?.nativeElement?.contentDocument?.documentElement?.style;
      if (this.printMode !== 'off' && style) {
        // ASPECT hides overflow on the body. Allow scrolling within the fixed review iframe.
        const previousOverflow = style.overflowY;
        const previousPriority = style.getPropertyPriority('overflow-y');
        style.overflowY = 'auto';
        this.restoreReviewPrintOverflow = () => {
          style.setProperty('overflow-y', previousOverflow, previousPriority);
        };
      }
      return;
    }

    this.playerHeight = '2000px';
    this.startAutoResize();
  }

  private resetReviewPrintOverflow() {
    this.restoreReviewPrintOverflow?.();
    this.restoreReviewPrintOverflow = undefined;
  }

  private clampPage(page: number): number {
    const max = Math.max(this.totalPages, 1);
    if (page < 1) return 1;
    if (page > max) return max;
    return page;
  }

  private onWindowResize() {
    this.stopReviewPanelResize();
    this.isNarrowLayout = window.innerWidth <= 1100;
  }

  private isAudioVideoCodingVariable(coding: CodingAsText): boolean {
    const id = coding.id?.toLowerCase() || '';
    const label = coding.label?.toLowerCase() || '';
    return (
      id.includes('audio') ||
      id.includes('video') ||
      label.includes('audio') ||
      label.includes('video')
    );
  }

  private isRelevantCodingVariable(coding: CodingAsText): boolean {
    return Boolean(
      coding.codes.length || coding.hasManualInstruction || (coding as any).manualInstructionText,
    );
  }

  private clampReviewPanelWidth(width: number): number {
    return Math.round(Math.min(720, Math.max(320, width)));
  }

  private stopReviewPanelResize() {
    const handle = this.panelResizeHandle;
    const pointerId = this.panelResizePointerId;
    this.panelResizePointerId = null;
    this.panelResizeHandle = null;
    this.applyPanelResize = undefined;
    window.removeEventListener('pointermove', this.panelResizeMoveHandler, true);
    window.removeEventListener('pointerup', this.panelResizeEndHandler, true);
    window.removeEventListener('pointercancel', this.panelResizeEndHandler, true);
    window.removeEventListener('blur', this.panelResizeBlurHandler);
    handle?.removeEventListener('lostpointercapture', this.panelResizeEndHandler);
    if (pointerId !== null && handle?.hasPointerCapture?.(pointerId)) {
      handle.releasePointerCapture(pointerId);
    }
  }

  private startAutoResize() {
    this.stopAutoResize();
    this.autoResizeInterval = setInterval(() => {
      try {
        const frame = this.playerFrame?.nativeElement;
        const doc = frame?.contentDocument || frame?.contentWindow?.document;
        if (doc && doc.body) {
          const height = Math.max(doc.body.scrollHeight, doc.documentElement.scrollHeight, 600);
          if (height > 0 && this.playerHeight !== `${height}px`) {
            this.playerHeight = `${height}px`;
          }
        }
      } catch (_e) {
        // Fallback for cross-origin or other errors
      }
    }, 500);
  }

  private stopAutoResize() {
    if (this.autoResizeInterval) {
      clearInterval(this.autoResizeInterval);
      this.autoResizeInterval = null;
    }
  }
}
