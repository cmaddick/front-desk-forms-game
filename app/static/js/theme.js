// The colour theme: Light (the default), Dark, High contrast, or Match my computer.
//
// This is a classic script, not a module, loaded in <head> before the stylesheet,
// so the theme is set before the page is drawn and there's no white flash. It is a
// separate file rather than inline because the Content Security Policy allows only
// scripts from our own origin. See docs/decisions.md, "Dark mode and high contrast".
//
// The choice is kept in localStorage under frontdesk:theme. It identifies nobody and
// never leaves the browser. The Theme list (#theme-select) is in each page's app bar.
(function () {
  'use strict';

  var KEY = 'frontdesk:theme';
  var CHOICES = ['light', 'dark', 'contrast', 'system'];
  var root = document.documentElement;
  var darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
  var contrastQuery = window.matchMedia('(prefers-contrast: more)');

  function storedChoice() {
    try {
      var value = window.localStorage.getItem(KEY);
      return CHOICES.indexOf(value) >= 0 ? value : 'light';
    } catch (error) {
      return 'light'; // storage blocked: just use the default
    }
  }

  // "Match my computer" follows the computer's settings: more contrast first, then dark.
  function themeFor(choice) {
    if (choice !== 'system') return choice;
    if (contrastQuery.matches) return 'contrast';
    return darkQuery.matches ? 'dark' : 'light';
  }

  function apply() {
    var choice = storedChoice();
    root.setAttribute('data-theme', themeFor(choice));
    var select = document.getElementById('theme-select');
    if (select) select.value = choice;
  }

  function choose(choice) {
    try {
      window.localStorage.setItem(KEY, choice);
    } catch (error) {
      // Storage blocked: the theme still changes for this page.
      root.setAttribute('data-theme', themeFor(choice));
      return;
    }
    apply();
  }

  function listen(query) {
    if (query.addEventListener) query.addEventListener('change', apply);
    else if (query.addListener) query.addListener(apply); // older browsers
  }

  apply();
  listen(darkQuery);
  listen(contrastQuery);

  // Another tab (the game, the board, the dashboard) changed the theme.
  window.addEventListener('storage', function (event) {
    if (event.key === KEY) apply();
  });

  document.addEventListener('DOMContentLoaded', function () {
    var select = document.getElementById('theme-select');
    if (!select) return;
    select.value = storedChoice();
    select.addEventListener('change', function () { choose(select.value); });
  });
}());
