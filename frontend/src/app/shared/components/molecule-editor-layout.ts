// The pinned 1.1.0 editor derives its SVG viewBox from app-editor-canvas.
// Keep that coordinate space at the largest size the dialog can offer
// (1100px minus padding and borders). Fit the SVG, not the widget controls,
// into the available space. The editor maps pointer events through getScreenCTM.
export const MOLECULE_LAYOUT = `
  app-molecule-editor app-editor-canvas {
    width: 1074px;
    height: 720px;
    pointer-events: none;
    --drawing-width: calc(100vw - 176px);
    --drawing-left: 56px;
    --drawing-center: 360px;
  }
  app-editor-canvas > svg {
    position: absolute;
    pointer-events: auto;
    /* Only the fitted SVG accepts drawing gestures. Mark its actual bounds. */
    background: white;
    outline: 1px solid #8da3a0;
    outline-offset: -1px;
    left: var(--drawing-left);
    top: var(--drawing-center);
    transform: translateY(-50%);
    width: var(--drawing-width);
    height: calc(var(--drawing-width) * 720 / 1074);
  }
  @media (max-width: 780px) {
    /* Move the side palettes below the drawing so they never cover atoms. */
    app-molecule-editor app-editor-canvas {
      --drawing-width: min(100vw, 680px);
      --drawing-left: calc((100vw - var(--drawing-width)) / 2);
      --drawing-center: 328px;
    }
    .main-container app-editor-controls .toolbar:is(.top, .left, .right) {
      flex-flow: row wrap;
      gap: 4px;
      padding: 4px;
      max-width: 100%;
      box-sizing: border-box;
    }
    app-editor-controls .toolbar.top .divider { height: 24px !important; margin: 0 2px !important; }
    .main-container app-editor-controls .toolbar:is(.left, .right) .divider,
    app-editor-controls .element-columns-divider { display: none; }
    .main-container app-editor-controls .toolbar.right :is(.element-columns-container, .element-column) {
      display: contents;
    }
    .main-container app-editor-controls :is(.left-container, .right-container) {
      inset: auto 0 48px;
      align-items: center;
    }
    .main-container app-editor-controls .right-container { bottom: 102px; }
  }
  @media (max-width: 510px) {
    app-molecule-editor app-editor-canvas { --drawing-center: 290px; }
    .main-container app-editor-controls .right-container { bottom: 146px; }
  }
`;
