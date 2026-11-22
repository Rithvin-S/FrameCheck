/**
 * Shared Viewport-Aware Popover Positioning Utility
 *
 * Provides shared boundary detection, viewport clamping, stacking-context breakout,
 * and upward/downward auto-placement for top header and floating toolbar popovers
 * (such as Active Collaborators Popover and Workspace Layout Menu Popover).
 *
 * @param {HTMLElement} triggerEl - Trigger button element
 * @param {Object} options
 * @param {number} [options.preferredWidth=320] - Preferred popover width in px
 * @param {number} [options.estimatedHeight=400] - Estimated height used to evaluate upward vs downward placement
 * @param {number} [options.maxLimitHeight=520] - Upper bound on max-height
 * @param {number} [options.margin=12] - Minimum margin from viewport edges in px
 * @param {number} [options.gap=8] - Spacing between trigger button and popover edge in px
 * @param {'right'|'left'|'center'|'auto'} [options.align='right'] - Horizontal alignment relative to trigger
 * @param {boolean} [options.preferBelow=false] - When true, prefers opening downward unless space below is constrained
 * @returns {Object|null} Coords object { left, top, bottom, maxHeight, width, openUpward } or null
 */
export function calculatePopoverCoords(triggerEl, {
  preferredWidth = 320,
  estimatedHeight = 400,
  maxLimitHeight = 520,
  margin = 12,
  gap = 8,
  align = 'right',
  preferBelow = false,
} = {}) {
  if (!triggerEl || typeof window === 'undefined') return null;

  const btnRect = triggerEl.getBoundingClientRect();
  const popoverWidth = Math.min(preferredWidth, window.innerWidth - (margin * 2));

  const spaceAbove = btnRect.top - margin;
  const spaceBelow = window.innerHeight - btnRect.bottom - margin;

  // Prefer opening above or below based on preferBelow and space availability without clipping
  const openUpward = preferBelow
    ? spaceBelow < estimatedHeight && spaceAbove > spaceBelow && spaceAbove >= 160
    : spaceAbove >= estimatedHeight || (spaceAbove > spaceBelow && spaceAbove >= 160);

  // Auto-alignment: align left if trigger is in left half of screen, right if in right half
  const isLeftHalf = (btnRect.left + (btnRect.width / 2)) < (window.innerWidth / 2);
  const effectiveAlign = align === 'auto' ? (isLeftHalf ? 'left' : 'right') : align;

  // Neatly align horizontally with the button (default right-aligned to trigger, center or left), clamped safely within viewport margins
  const idealLeft = effectiveAlign === 'center'
    ? btnRect.left + (btnRect.width / 2) - (popoverWidth / 2)
    : effectiveAlign === 'right'
      ? btnRect.right - popoverWidth
      : btnRect.left;
  const clampedLeft = Math.max(margin, Math.min(idealLeft, window.innerWidth - popoverWidth - margin));

  const availableHeight = openUpward ? spaceAbove - gap : spaceBelow - gap;
  const maxHeight = Math.max(160, Math.min(maxLimitHeight, availableHeight));

  return {
    left: Math.round(clampedLeft),
    top: openUpward ? 'auto' : Math.round(btnRect.bottom + gap),
    bottom: openUpward ? Math.round(window.innerHeight - btnRect.top + gap) : 'auto',
    maxHeight: Math.round(maxHeight),
    width: Math.round(popoverWidth),
    openUpward,
  };
}


/**
 * Lateral/Vertical Viewport-Aware Popover Positioning Utility
 *
 * Designed for sidebar and tool settings triggers (such as Structured Properties).
 * Prefers opening to the right of the trigger button when space permits.
 * If space to the right is insufficient, automatically falls back to the left, below, or above,
 * preventing clipping outside the viewport.
 *
 * @param {HTMLElement} triggerEl - Trigger button element
 * @param {Object} options
 * @param {number} [options.preferredWidth=380] - Preferred popover width in px
 * @param {number} [options.estimatedHeight=420] - Estimated popover height in px
 * @param {number} [options.maxLimitHeight=540] - Upper bound on max-height in px
 * @param {number} [options.margin=12] - Minimum margin from viewport edges in px
 * @param {number} [options.gap=8] - Spacing between trigger button and popover edge in px
 * @returns {Object|null} Coords object { left, top, bottom, width, maxHeight, placement } or null
 */
export function calculateLateralPopoverCoords(triggerEl, {
  preferredWidth = 380,
  estimatedHeight = 420,
  maxLimitHeight = 540,
  margin = 12,
  gap = 8,
} = {}) {
  if (!triggerEl || typeof window === 'undefined') return null;

  const btnRect = triggerEl.getBoundingClientRect();
  const popoverWidth = Math.min(preferredWidth, window.innerWidth - (margin * 2));

  const spaceRight = window.innerWidth - btnRect.right - margin;
  const spaceLeft = btnRect.left - margin;
  const spaceBelow = window.innerHeight - btnRect.bottom - margin;
  const spaceAbove = btnRect.top - margin;

  let placement = 'right';

  // 1. Prefer opening to the right when sufficient space exists
  if (spaceRight >= popoverWidth) {
    placement = 'right';
  } else if (spaceLeft >= popoverWidth) {
    // 2. If insufficient space to the right, open to the left
    placement = 'left';
  } else if (spaceBelow >= Math.min(estimatedHeight, 220)) {
    // 3. Otherwise position below
    placement = 'below';
  } else {
    // 4. Or position above if more space above
    placement = spaceAbove > spaceBelow ? 'above' : 'below';
  }

  let left, top, bottom;
  let maxHeight;

  if (placement === 'right') {
    left = Math.round(btnRect.right + gap);
    const availableHeight = window.innerHeight - (margin * 2);
    maxHeight = Math.min(maxLimitHeight, availableHeight);

    // Align top with the trigger button, but clamp to avoid overflowing bottom edge
    let idealTop = btnRect.top;
    if (idealTop + estimatedHeight > window.innerHeight - margin) {
      idealTop = Math.max(margin, window.innerHeight - margin - estimatedHeight);
    }
    top = Math.round(Math.max(margin, idealTop));
    bottom = 'auto';
  } else if (placement === 'left') {
    left = Math.round(btnRect.left - gap - popoverWidth);
    const availableHeight = window.innerHeight - (margin * 2);
    maxHeight = Math.min(maxLimitHeight, availableHeight);

    let idealTop = btnRect.top;
    if (idealTop + estimatedHeight > window.innerHeight - margin) {
      idealTop = Math.max(margin, window.innerHeight - margin - estimatedHeight);
    }
    top = Math.round(Math.max(margin, idealTop));
    bottom = 'auto';
  } else if (placement === 'below') {
    let idealLeft = btnRect.left;
    left = Math.round(Math.max(margin, Math.min(idealLeft, window.innerWidth - popoverWidth - margin)));
    top = Math.round(btnRect.bottom + gap);
    bottom = 'auto';
    maxHeight = Math.min(maxLimitHeight, spaceBelow - gap);
  } else {
    let idealLeft = btnRect.left;
    left = Math.round(Math.max(margin, Math.min(idealLeft, window.innerWidth - popoverWidth - margin)));
    top = 'auto';
    bottom = Math.round(window.innerHeight - btnRect.top + gap);
    maxHeight = Math.min(maxLimitHeight, spaceAbove - gap);
  }

  // Final viewport clamping safety
  left = Math.max(margin, Math.min(left, window.innerWidth - popoverWidth - margin));

  return {
    left,
    top,
    bottom,
    width: Math.round(popoverWidth),
    maxHeight: Math.max(180, Math.round(maxHeight)),
    placement,
  };
}
