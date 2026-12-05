(function () {
  'use strict';

  var root = document.documentElement;
  var css = window.CSS;
  if (!css || !css.supports ||
      !(css.supports('backdrop-filter', 'blur(1px)') || css.supports('-webkit-backdrop-filter', 'blur(1px)')) ||
      !window.requestAnimationFrame || !window.cancelAnimationFrame || !window.matchMedia) {
    root.setAttribute('data-glass-tier', 'lite');
    return;
  }

  var tiers = ['lite', 'balanced', 'full'];
  var forcedColors = window.matchMedia('(forced-colors: active)');
  var measuredTier = 2;

  function applyTier() {
    root.setAttribute('data-glass-tier', forcedColors.matches ? 'lite' : tiers[measuredTier]);
  }

  window.addEventListener('load', applyTier);
  if (forcedColors.addEventListener) forcedColors.addEventListener('change', applyTier);
  applyTier();
}());
