/* Tiny polyfills so the app still starts on older browsers (e.g. Chrome ~75-110).
   Written in ES5 on purpose: this runs before anything else and must never throw. */
(function () {
  function def(obj, name, fn) {
    try {
      if (!obj[name]) Object.defineProperty(obj, name, { value: fn, writable: true, configurable: true });
    } catch (e) { /* ignore */ }
  }

  def(Object, 'hasOwn', function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); });

  function at(i) {
    var n = Math.trunc(i) || 0;
    if (n < 0) n += this.length;
    return n < 0 || n >= this.length ? undefined : this[n];
  }
  def(Array.prototype, 'at', at);
  def(String.prototype, 'at', function (i) { var n = Math.trunc(i) || 0; if (n < 0) n += this.length; return n < 0 || n >= this.length ? undefined : this.charAt(n); });

  def(Array.prototype, 'findLast', function (fn, thisArg) {
    for (var i = this.length - 1; i >= 0; i--) if (fn.call(thisArg, this[i], i, this)) return this[i];
    return undefined;
  });
  def(Array.prototype, 'findLastIndex', function (fn, thisArg) {
    for (var i = this.length - 1; i >= 0; i--) if (fn.call(thisArg, this[i], i, this)) return i;
    return -1;
  });
  def(Array.prototype, 'toSorted', function (cmp) { return Array.prototype.slice.call(this).sort(cmp); });
  def(Array.prototype, 'toReversed', function () { return Array.prototype.slice.call(this).reverse(); });
  def(Array.prototype, 'toSpliced', function () { var c = Array.prototype.slice.call(this); Array.prototype.splice.apply(c, arguments); return c; });
  def(Array.prototype, 'with', function (i, v) {
    var c = Array.prototype.slice.call(this); var n = Math.trunc(i) || 0; if (n < 0) n += c.length;
    if (n < 0 || n >= c.length) throw new RangeError('Invalid index');
    c[n] = v; return c;
  });

  def(String.prototype, 'replaceAll', function (search, rep) {
    if (search instanceof RegExp) return this.replace(search, rep);
    return this.split(String(search)).join(typeof rep === 'function' ? rep(String(search)) : rep);
  });

  def(Object, 'groupBy', function (items, keyFn) {
    var out = Object.create(null); var i = 0;
    for (var it of items) { var k = keyFn(it, i++); (out[k] || (out[k] = [])).push(it); }
    return out;
  });

  def(Promise, 'withResolvers', function () {
    var resolve, reject;
    var promise = new Promise(function (res, rej) { resolve = res; reject = rej; });
    return { promise: promise, resolve: resolve, reject: reject };
  });

  if (typeof URL !== 'undefined') {
    def(URL, 'canParse', function (u, b) { try { new URL(u, b); return true; } catch (e) { return false; } });
  }

  if (typeof globalThis !== 'undefined' && !globalThis.structuredClone) {
    globalThis.structuredClone = function (v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); };
  }

  if (typeof crypto !== 'undefined' && crypto.getRandomValues && !crypto.randomUUID) {
    try {
      crypto.randomUUID = function () {
        var b = new Uint8Array(16); crypto.getRandomValues(b);
        b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
        var h = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); });
        return h.slice(0, 4).join('') + '-' + h.slice(4, 6).join('') + '-' + h.slice(6, 8).join('') + '-' + h.slice(8, 10).join('') + '-' + h.slice(10).join('');
      };
    } catch (e) { /* ignore */ }
  }

  if (typeof AbortSignal !== 'undefined') {
    def(AbortSignal, 'timeout', function (ms) { var c = new AbortController(); setTimeout(function () { c.abort(); }, ms); return c.signal; });
  }
})();
