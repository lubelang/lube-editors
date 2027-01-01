'use strict';
// Lube's keywords, type names and built-in globals, with the signatures and
// docs shown in hover, completion and signature help.
//
// Sources: KEYWORDS in src/lexer.c, BUILTINS in src/builtins.c, TYPE_NAMES in
// src/value.c, and the README. `npm run sync` compares these lists with an
// interpreter checkout and reports any drift.

const KEYWORDS = [
    'and', 'break', 'catch', 'class', 'continue', 'else', 'extends', 'false', 'fn', 'for', 'if',
    'import', 'imut', 'in', 'is', 'mut', 'nil', 'not', 'on', 'or', 'package', 'return', 'super', 'this', 'throw', 'true',
    'try', 'unsafe', 'while',
];

// Type names: a bare name is the type's default value, Type(x) converts, and
// Type[] is an empty typed list. `Range` is only reported by type().
const TYPES = {
    str: 'Text: the type of every string literal. `str(x)` turns any value into text. A `str` and a `String` object never convert into each other implicitly, but compare equal when their text is the same.',
    String: 'A String object, made with `String(x)`, with read-only fields `.length`, `.value`, `.upper`, `.lower`, `.chars` and `.words`. A `String` variable or `String[]` list refuses a plain `str`; the two compare equal by text.',
    Number: 'A 64-bit float. A bare `Number` is `0`; `Number(x, fallback?)` converts.',
    Bool: '`true` or `false`. A bare `Bool` is `false`; `Bool(x)` is `x`\'s truthiness (only `false` is falsy).',
    Object: 'Fields in insertion order. A bare `Object` is `{}`; `Object(pairs)` builds one from `[key, value]` pairs.',
    Map: 'A map whose keys can be any value. `Map[K, V]` makes a typed map; `Map(x)` builds one from an Object, a Map or `[key, value]` pairs.',
    List: 'A list of any values. A bare `List` is `[]`; `List(x)` makes a plain list from a list, range, string or object.',
    Function: 'A function value. `Function(f)` checks that `f` is a function.',
    Range: 'The type of `a..b` (excludes `b`) and `a..=b` (includes `b`).',
    Channel: 'A queue for sending values between isolates (values are copied). A bare `Channel` is a new unbounded channel; `Channel(n)` has room for `n`. `for v in ch` loops until the channel is closed.',
    Bytes: 'Raw bytes: a save file, an asset, a network packet. `b[i]` is a byte (0 to 255); it changes in place, and a copy is a separate value. `Bytes("hi")`, `Bytes(n)` (n zeros), `Bytes([1, 2, 3])`; a bare `Bytes` is empty. Methods: `pack`, `unpack`, `decode`, `hex`, `slice`.',
    Money: 'An amount of a currency, exact to its smallest unit (cents, yen, fils) in 64 bits, so sums never drift. `m(19.99)`, `m(5, "EUR")`, `m("0.10", "PHP")`; a bare `Money` is zero in the default currency. Arithmetic stays in its currency and rounds half up; two currencies never mix (`to(code, rate)` converts). Methods: `split`, `allocate`, `to`, `round`, `format`; properties: `amount`, `units`, `currency`, `symbol`, `decimals`.',
    Isolate: 'A function running on its own core, started with `spawn(f, ...)`; `iso.join()` waits for it and gives its result (or raises its error). There is no default value. The program waits for every isolate before it exits, and when every isolate is waiting, that is a deadlock error.',
};

const INT_TYPES = [
    ['int8', '-128', '127'],
    ['int16', '-32768', '32767'],
    ['int32', '-2147483648', '2147483647'],
    ['int64', '-9223372036854775808', '9223372036854775807'],
    ['uint8', '0', '255'],
    ['uint16', '0', '65535'],
    ['uint32', '0', '4294967295'],
    ['uint64', '0', '18446744073709551615'],
];
for (const [name, lo, hi] of INT_TYPES) {
    TYPES[name] = `A sized integer from ${lo} to ${hi}. Arithmetic is overflow-checked, and different integer types don't mix.`;
}

const CONSTANTS = {
    PI: { doc: 'π, 3.141592653589793.', kind: 'constant' },
    INF: { doc: 'Positive infinity.', kind: 'constant' },
    args: { doc: 'The command-line arguments after the script name, as a list of strings.', kind: 'variable' },
};

// name: [parameter lists, doc]. A parameter ending in `?` is optional; one
// starting with `...` takes any number of values; `&` means the function
// changes that argument (method style passes it automatically: xs.push(4)).
const F = {
    // output and input
    print: [['...values'], 'Prints the values separated by spaces, then a newline.'],
    write: [['...values'], 'Prints the values separated by spaces, without a newline.'],
    input: [['prompt?'], 'Reads a line from standard input, without the newline. At end of input it raises an error you can catch.'],
    read_file: [['path'], 'The whole file as a string.'],
    write_file: [['path', 'text'], 'Writes `text` to the file, replacing what was there.'],
    append_file: [['path', 'text'], 'Adds `text` to the end of the file.'],
    exit: [['code?'], 'Stops the program with the given exit status (default 0).'],
    clock: [[], 'CPU time used so far, in seconds.'],
    time: [[], 'The current Unix time, in seconds.'],

    // types and conversion
    type: [['x'], 'The name of `x`\'s type: `str`, `String`, `Number`, `Bool`, `Object`, `Map`, `List`, `Function`, `Range`, a sized integer such as `int32`, a typed list such as `str[]`, a class name for an instance, or `Class` for a class itself.'],
    str: [['x'], '`x` as text (a `str`, the type of string literals): `str(42)` is `"42"`.'],
    repr: [['x'], '`x` as it would be written in code: `repr("a")` is `"\\"a\\""`.'],
    num: [['x', 'fallback?'], '`x` as a number. Text that isn\'t a number raises an error, or gives `fallback` when one is passed.'],
    int: [['x', 'fallback?'], '`x` as a whole number (the fraction is dropped). Text that isn\'t a number raises an error, or gives `fallback`.'],
    bool: [['x'], '`x`\'s truthiness: only `false` is falsy, so `0`, `""` and `[]` are all true.'],
    String: [['x?'], 'A String object holding `x`\'s text; `String()` holds `""`. It has read-only fields `.length`, `.value`, `.upper`, `.lower`, `.chars` and `.words`. For plain text use `str(x)`.'],
    Number: [['x?', 'fallback?'], 'Converts `x` to a number: `Number("3.5")`. Gives `fallback` when `x` isn\'t a number. With no argument it is `0`.'],
    Bool: [['x?'], '`x`\'s truthiness (only `false` is falsy). With no argument it is `false`.'],
    Object: [['x?'], 'An Object from an Object, a Map or `[key, value]` pairs. With no argument it is `{}`.'],
    Map: [['x?'], 'A Map (keys of any type) from an Object, a Map or `[key, value]` pairs. With no argument it is empty.'],
    List: [['x?'], 'A plain list that accepts any items, from a list, range, string or object: `List("abc")` is `["a", "b", "c"]`. With no argument it is `[]`.'],
    Function: [['f'], 'Checks that `f` is a function and returns it.'],

    // change a list or object in place
    push: [['&xs', '...items'], 'Adds the items to the end of the list.'],
    pop: [['&xs'], 'Removes and returns the last item of the list.'],
    insert: [['&xs', 'i', 'x'], 'Inserts `x` into the list at index `i`.'],
    remove: [['&xs', 'i'], 'Removes and returns the item at index `i`.'],
    delete: [['&obj', 'key'], 'Removes `key` from the object. Returns whether it was there. Class instances have fixed fields, so they refuse it.'],
    clear: [['&x'], 'Empties the list or object. Class instances have fixed fields, so they refuse it.'],

    // lists
    len: [['x'], 'The number of items in a list or object, or of bytes in a string.'],
    slice: [['x', 'start?', 'end?'], 'The part of a list or string from `start` (default 0) up to (not including) `end` (default: the end).'],
    reverse: [['xs'], 'A reversed copy.'],
    sort: [['xs', 'compare?'], 'A sorted copy. `compare(a, b)` returns a number (negative means `a` goes first) or a bool (`true` means `a` goes first).'],
    contains: [['x', 'item'], 'Whether the list or string contains `item`.'],
    index_of: [['x', 'item'], 'The index of the first `item` in the list or string, or -1.'],
    join: [['xs', 'sep?'], 'The items as one string with `sep` between them (default `""`). On an Isolate, `iso.join()` waits for it to finish and gives its result.'],
    zip: [['a', 'b'], 'Pairs of items: `zip([1, 2], ["a", "b"])` is `[[1, "a"], [2, "b"]]`.'],
    list: [['x?'], 'A plain list from `x`. An older name for `List(x)`.'],

    // objects
    keys: [['obj'], 'The keys of the object, in insertion order.'],
    values: [['obj'], 'The values of the object, in insertion order.'],
    items: [['obj'], 'The `[key, value]` pairs of the object.'],
    has: [['obj', 'key'], 'Whether the object has `key`.'],
    get: [['obj', 'key', 'default?'], '`obj[key]`, or `default` when the key is missing. A missing key without a default is an error.'],

    // functional
    map: [['xs', 'f'], 'A new list of `f(item)` for each item. If `f` takes two parameters it also gets the index.'],
    filter: [['xs', 'f'], 'The items for which `f(item)` is true. If `f` takes two parameters it also gets the index.'],
    each: [['xs', 'f'], 'Calls `f(item)` for each item. If `f` takes two parameters it also gets the index.'],
    reduce: [['xs', 'f', 'start?'], 'Combines the items with `f(total, item)`, starting from `start`.'],
    find: [['xs', 'f', 'default?'], 'The first item for which `f(item)` is true. If none matches: `default`, or an error.'],
    find_index: [['xs', 'f'], 'The index of the first item for which `f(item)` is true, or -1.'],
    any: [['xs', 'f?'], 'Whether `f(item)` (or the item itself) is true for at least one item.'],
    all: [['xs', 'f?'], 'Whether `f(item)` (or the item itself) is true for every item.'],
    sum: [['xs'], 'The sum of the items, added like `+` (sized integers stay overflow-checked).'],
    min: [['...values'], 'The smallest of the arguments, or of the items of a single list.'],
    max: [['...values'], 'The largest of the arguments, or of the items of a single list.'],
    range: [[['end'], ['start', 'end', 'step?']], 'The numbers from `start` (default 0) up to (not including) `end`, counting by `step`.'],
    Range: [[['end'], ['start', 'end', 'step?']], 'The numbers from `start` (default 0) up to (not including) `end`, counting by `step`. The same as `range`.'],

    // strings
    upper: [['s'], '`s` in upper case.'],
    lower: [['s'], '`s` in lower case.'],
    trim: [['s'], '`s` without leading and trailing whitespace.'],
    split: [['s', 'sep?'], 'Splits `s` at each `sep`, or at runs of whitespace when `sep` is left out.'],
    replace: [['s', 'old', 'new'], '`s` with every `old` replaced by `new`.'],
    starts_with: [['s', 'prefix'], 'Whether `s` starts with `prefix`.'],
    ends_with: [['s', 'suffix'], 'Whether `s` ends with `suffix`.'],
    chars: [['s'], 'The characters of `s` as a list (UTF-8 aware).'],
    ord: [['ch'], 'The Unicode code point of a one-character string.'],
    chr: [['code'], 'The one-character string for a Unicode code point.'],
    pad_left: [['x', 'width', 'fill?'], '`x` as text, padded on the left to `width` with `fill` (default a space).'],
    pad_right: [['x', 'width', 'fill?'], '`x` as text, padded on the right to `width` with `fill` (default a space).'],
    fixed: [['n', 'digits?'], '`n` as text with exactly `digits` decimals (default 2).'],

    // math
    abs: [['x'], 'The absolute value of `x`.'],
    floor: [['x'], '`x` rounded down.'],
    ceil: [['x'], '`x` rounded up.'],
    round: [['x', 'digits?'], '`x` rounded to `digits` decimals (default 0).'],
    sqrt: [['x'], 'The square root of `x`.'],
    pow: [['x', 'y'], '`x` to the power `y` (same as `x ** y`).'],
    sin: [['x'], 'The sine of `x` (radians).'],
    cos: [['x'], 'The cosine of `x` (radians).'],
    tan: [['x'], 'The tangent of `x` (radians).'],
    atan2: [['y', 'x'], 'The angle of the point (`x`, `y`), in radians.'],
    log: [['x', 'base?'], 'The natural logarithm of `x`, or its logarithm in `base`.'],
    exp: [['x'], '*e* to the power `x`.'],

    // random
    random: [[], 'A random number from 0 up to (not including) 1.'],
    random_int: [['lo', 'hi'], 'A random whole number from `lo` to `hi`, both included.'],
    seed: [['n'], 'Seeds the random generator so the same numbers come out again.'],
    choice: [['xs'], 'A random item of the list.'],
    shuffle: [['xs'], 'A shuffled copy of the list.'],

    // reflection (src/reflect.c)
    class_of: [['x'], 'The class of an instance. A class is a value: it prints as `<class Dog>`, `type()` calls it `Class`, and `c.name` is its name.'],
    parent_of: [['c'], 'The class that `c` extends (`c` is a class or an instance).'],
    fields: [['c'], 'A `{name, type}` object for each field of the class or instance.'],
    methods: [['c'], 'The names of the methods of the class or instance, inherited ones too.'],
    signature: [[['f'], ['c', 'method']], 'The signature of a function, or of a class\'s method: `{name, params: [{name, type, mode, has_default}], returns, builtin}`.'],
    get_field: [['x', 'name'], 'A field or key of `x`, by name.'],
    set_field: [['&x', 'name', 'value'], 'Changes a field or key of `x` by name, checked against the field\'s declared type.'],
    call_method: [['x', 'name', '...args'], 'Calls the method called `name` on `x` with the arguments.'],
    has_method: [['x', 'name'], 'Whether `x` has a method called `name`.'],
    classes: [[], 'Every class the program has made.'],
    find_class: [['name'], 'The class with this name.'],
    globals: [[], 'The names of the program\'s global variables, functions and classes.'],

    // isolates and channels (src/isolate.c)
    channel: [['n?'], 'A new channel: a queue with room for `n` values, or unbounded. Values sent on it are copied.'],
    Channel: [['n?'], 'A new channel: a queue with room for `n` values, or unbounded. The same as `channel(n)`.'],
    send: [['ch', 'value'], 'Sends a copy of `value` on the channel, waiting while a bounded channel is full.'],
    receive: [['ch'], 'The next value from the channel, waiting until one arrives. An error once the channel is closed and empty.'],
    try_receive: [['ch', 'default'], 'The next value from the channel if one is waiting, otherwise `default`.'],
    close: [['ch'], 'Closes the channel: receivers still get the values left in it, then `for v in ch` loops end.'],
    take: [['ch', 'n'], 'The next `n` values from the channel, as a list.'],
    spawn: [['f', '...args'], 'Runs the top-level function `f` with the arguments in a new isolate on its own core, and returns the Isolate: `iso.join()` gives its result. The isolate first runs the program\'s declarations; it shares no values with others, only channels.'],
    cores: [[], 'How many cores this machine has.'],
    parallel_map: [['xs', 'f'], 'Like `map`, with the list split into one slice per core, each mapped by `f` in an isolate of its own. The results keep their order.'],

    // bytes and time (src/io.c)
    Bytes: [['x?'], 'Bytes from a str (its UTF-8 bytes), a number `n` (n zeros), a list of bytes, or other Bytes. With no argument it is empty.'],
    now: [[], 'A steady clock, in seconds (to the microsecond), for timing a game loop.'],
    sleep: [['seconds'], 'Waits for that many seconds.'],

    // money (src/money.c)
    m: [['amount?', 'currency?'], 'An amount of money: a Number, a sized integer or text (`"1,234.50"`), in a currency given by its ISO code (`"EUR"`) or symbol (`"€"`), or the default one. Held exactly in the currency\'s smallest unit; a Number counts as the decimal it is written as (`m(2.675)` is $2.68).'],
    Money: [['amount?', 'currency?'], 'The same as `m(amount, currency)`. With no argument, zero in the default currency.'],
    currency: [['code?'], 'Sets the default currency for `m()` (an ISO code or a symbol), or with no argument gives it. Each isolate starts with its spawner\'s.'],
    add_currency: [['code', 'symbol', 'decimals'], 'Adds a currency of your own: `add_currency("BTC", "₿", 8)`.'],

    // bitwise, wrapping, saturating, and bit-casts (src/builtins.c)
    band: [['a', 'b'], 'Bitwise AND of two sized integers (same as `a & b`).'],
    bor: [['a', 'b'], 'Bitwise OR of two sized integers (also callable as `a.bor(b)` or `a | bor(b)`).'],
    bxor: [['a', 'b'], 'Bitwise XOR of two sized integers (same as `a ^ b`).'],
    bnot: [['a'], 'Bitwise NOT of a sized integer (same as `~a`).'],
    shl: [['a', 'bits'], 'Left shift of a sized integer by `bits` (`0 <= bits < width`, same as `a << bits`).'],
    shr: [['a', 'bits'], 'Right shift of a sized integer by `bits` (logical for unsigned, arithmetic for signed; same as `a >> bits`).'],
    rotl: [['a', 'bits'], 'Rotates the bits of a sized integer left by `bits`.'],
    rotr: [['a', 'bits'], 'Rotates the bits of a sized integer right by `bits`.'],
    clz: [['a'], 'Counts leading zero bits in a sized integer.'],
    ctz: [['a'], 'Counts trailing zero bits in a sized integer.'],
    popcount: [['a'], 'Counts the set bits (1-bits) in a sized integer.'],
    bswap: [['a'], 'Reverses the byte order (endianness) of a sized integer.'],
    wrapping_add: [['a', 'b'], 'Two\'s-complement wrapping addition of sized integers (never overflows).'],
    wrapping_sub: [['a', 'b'], 'Two\'s-complement wrapping subtraction of sized integers (never overflows).'],
    wrapping_mul: [['a', 'b'], 'Two\'s-complement wrapping multiplication of sized integers (never overflows).'],
    wrapping_neg: [['a'], 'Two\'s-complement wrapping negation of a sized integer.'],
    saturating_add: [['a', 'b'], 'Saturating addition of sized integers (clamps at the type\'s min/max on overflow).'],
    saturating_sub: [['a', 'b'], 'Saturating subtraction of sized integers (clamps at the type\'s min/max on overflow).'],
    saturating_mul: [['a', 'b'], 'Saturating multiplication of sized integers (clamps at the type\'s min/max on overflow).'],
    bit_cast_f32: [['u'], 'Reinterprets a `uint32`\'s 32 bits as an IEEE-754 float32 (returned as a Number).'],
    bit_cast_u32: [['x'], 'Reinterprets a Number (narrowed to IEEE-754 float32) as a `uint32`.'],
    bit_cast_f64: [['u'], 'Reinterprets a `uint64`\'s 64 bits as an IEEE-754 float64 (returned as a Number).'],
    bit_cast_u64: [['x'], 'Reinterprets a Number (IEEE-754 float64) as a `uint64`.'],

    // misc
    assert: [['cond', 'message?'], 'Raises an error (with `message`) when `cond` is false.'],
    hot_reload: [[], 'Applies the changes made to the program\'s files since it started (or since the last reload), and returns their paths. `lube --hot` does this by itself while the program runs.'],
};

for (const [name, lo, hi] of INT_TYPES) {
    F[name] = [['x?'], `Converts \`x\` to an ${name} (${lo} to ${hi}): a number (the fraction is dropped), a numeric string such as \`"42"\` or \`"0xff"\`, a bool or another integer type. A value that doesn't fit is an error. With no argument it is 0.`];
}

const BUILTINS = {};
for (const [name, [params, doc]] of Object.entries(F)) {
    const lists = Array.isArray(params[0]) ? params : [params];
    BUILTINS[name] = { name, signatures: lists.map((p) => signature(name, p)), doc };
}

// A signature: its label ("push(&xs, ...items)", or "scale(by: Number): Bool"
// with a return type) and each parameter's [start, end) offsets in that
// label, for signature help.
function signature(name, params, returns) {
    let label = name + '(';
    const offsets = [];
    params.forEach((p, i) => {
        if (i) label += ', ';
        offsets.push([label.length, label.length + p.length]);
        label += p;
    });
    label += ')' + (returns ? ': ' + returns : '');
    return { label, params, offsets, variadic: params.length > 0 && params[params.length - 1].startsWith('...') };
}

// Methods of built-in types (LUBE_METHOD): name -> [params without the receiver, doc].
const BYTES_METHODS = {
    pack: [['format', 'value', 'pos?'], 'Adds `value` at the end in a binary `format` (`u8`, `i8`, `u16`, `i16`, `u32`, `i32`, `u64`, `i64`, `f32`, `f64`; little-endian, or add `be`: `u16be`), or writes it at byte `pos`. Changes the Bytes in place.'],
    unpack: [['format', 'pos?'], 'The number in `format` at byte `pos` (default 0). `u64` and `i64` read as `uint64` and `int64`.'],
    decode: [[], 'The bytes as a str (UTF-8).'],
    hex: [[], 'The bytes in hexadecimal: `Bytes("hi").hex()` is `"6869"`.'],
    slice: [['start?', 'end?'], 'The bytes from `start` up to (not including) `end`, as Bytes.'],
    number: [['fallback'], 'The Number the bytes are the text of, or `fallback` if they are not one: `num(b.decode(), fallback)`, without the str in between.'],
    wyhash: [['seed?'], 'A fast 64-bit hash, as a `uint64`. `seed`: a `uint64` or a whole Number, 0 or more.'],
    crc32c: [[], 'The CRC-32C checksum, as used by iSCSI, ext4 and many file formats.'],
    clear: [[], 'Empties the Bytes, and keeps their memory for what comes next. Changes the Bytes in place.'],
};

const MONEY_METHODS = {
    split: [['n'], '`n` shares, as equal as can be, adding up exactly to the amount: `m(100).split(3)` is `[$33.34, $33.33, $33.33]`.'],
    allocate: [['ratios'], 'Shares in proportion to `ratios`, adding up exactly: `m(100).allocate([1, 2])` is `[$33.33, $66.67]`.'],
    to: [['currency', 'rate'], 'Converted to another currency at `rate`: `m(10).to("PHP", 58.25)` is ₱582.50.'],
    round: [['decimals?'], 'Rounded to whole units (or that many decimals), half up.'],
    format: [['options?'], 'As text another way: `{code: true}` gives `USD 1,234.50`, `{thousands: ".", decimal: ","}` gives `$1.234,50`, `{symbol: false}` leaves the symbol out.'],
};

// The methods and properties of the built-in types that have them.
const TYPE_METHODS = { Bytes: BYTES_METHODS, Money: MONEY_METHODS };
const TYPE_PROPERTIES = {
    Money: {
        amount: 'The amount, as a Number.',
        units: 'The amount in the currency\'s smallest unit: `m(19.99).units` is 1999.',
        currency: 'The currency\'s code, such as `"USD"`.',
        symbol: 'The currency\'s symbol, such as `"$"`.',
        decimals: 'How many decimals the currency has (2 for USD, 0 for JPY).',
    },
};

// The plugins that come with Lube (src/plugins/*.c): packages written in C,
// whose names exist after `import fs.*` (bare) or `import fs` (fs.open).
// functions: name -> [params, doc]; types: name -> {doc, ctor?: [params, doc], methods}.
const DRAWING = {
    width: [[], 'Its width, in pixels.'],
    height: [[], 'Its height, in pixels.'],
    clear: [['color?'], 'Fills it with `color` (by default black for a window, transparent for an image).'],
    pixel: [['x', 'y'], 'The color at x, y (transparent outside the edges).'],
    set_pixel: [['x', 'y', 'color'], 'Sets the pixel at x, y.'],
    line: [['x1', 'y1', 'x2', 'y2', 'color'], 'Draws a line.'],
    rect: [['x', 'y', 'w', 'h', 'color'], 'Draws a rectangle\'s outline.'],
    fill_rect: [['x', 'y', 'w', 'h', 'color'], 'Draws a filled rectangle.'],
    circle: [['x', 'y', 'r', 'color'], 'Draws a circle\'s outline.'],
    fill_circle: [['x', 'y', 'r', 'color'], 'Draws a filled circle.'],
    fill_triangle: [['x1', 'y1', 'x2', 'y2', 'x3', 'y3', 'color'], 'Draws a filled triangle.'],
    draw: [['img', 'x', 'y', 'options?'], 'Draws an image (or a window) with its top left at x, y. Options: `part: [x, y, w, h]` (a sprite of a sheet), `scale`, `scale_x`, `scale_y`, `flip_x`, `flip_y`, `rotate` (degrees, clockwise, around its middle) and `alpha` (0 to 1).'],
    text: [['s', 'x', 'y', 'color?', 'scale?'], 'Writes `s` in the built-in pixel font (white, scale 1, unless given).'],
    copy: [[], 'A copy of the pixels, as an Image.'],
    crop: [['x', 'y', 'w', 'h'], 'Part of it, as a new Image.'],
    to_png: [[], 'The pixels as a PNG file, in Bytes.'],
    save_png: [['path'], 'Writes the pixels to a PNG file.'],
};

const PLUGINS = {
    fs: {
        doc: 'Files and folders. Files are always read and written as bytes.',
        functions: {
            open: [['path', 'mode?'], 'Opens a file and gives a File. The mode: `"r"` (read, the default), `"w"` (write, emptied first), `"a"` (add at the end), or `"r+"`, `"w+"`, `"a+"` (read and write).'],
            exists: [['path'], 'Whether something is at `path`.'],
            is_dir: [['path'], 'Whether `path` is a folder.'],
            file_size: [['path'], 'The size of the file, in bytes.'],
            list_dir: [['path'], 'The names in the folder, sorted.'],
            make_dir: [['path'], 'Makes the folder, with the folders above it (nothing to do if it is there).'],
            remove_file: [['path'], 'Removes a file or an empty folder.'],
            rename_file: [['from', 'to'], 'Renames or moves a file, replacing `to`.'],
            read_bytes: [['path'], 'The whole file, as Bytes.'],
            write_bytes: [['path', 'bytes'], 'Writes the Bytes to the file, replacing it.'],
            read_into: [['&bytes', 'file', 'n', 'at?'], 'Adds up to `n` bytes of the File to the end of `bytes`, with no copy in between, and returns how many there were (fewer at the end of the file). With `at`, those at that position, and the File goes on reading where it was.'],
        },
        types: {
            File: {
                doc: 'An open file, from `open(path, mode)`. Copies share the one open file, which closes with the last of them (or at `close()`).',
                methods: {
                    read: [['n?'], 'Up to `n` bytes, as Bytes; with no `n`, the rest of the file.'],
                    read_line: [[], 'The next line as a str, without `"\\n"` or `"\\r\\n"`. An error at the end of the file.'],
                    write: [['data'], 'Writes a str or Bytes, and returns how many bytes were written.'],
                    seek: [['pos', 'from?'], 'Moves to `pos`, counted from `"start"` (the default), `"current"` or `"end"`.'],
                    tell: [[], 'Where it is in the file, in bytes from the start.'],
                    size: [[], 'The size of the file, in bytes.'],
                    flush: [[], 'Writes out what is waiting to be written.'],
                    eof: [[], 'Whether the end of the file has been reached.'],
                    close: [[], 'Closes the file, for every copy of it; using it after that is an error.'],
                },
            },
        },
    },
    net: {
        doc: 'Sockets, TCP and UDP, for games and their servers. Nothing waits unless asked to: each call that reads takes the seconds to wait first.',
        functions: {
            tcp_listen: [['port', 'host?'], 'A TCP server on `port` (on every address of this machine, or just `host`): `s.accept()` gives its new connections.'],
            tcp_connect: [['host', 'port', 'wait?'], 'A TCP connection; waits up to `wait` seconds (default 10). `c.send(data)`, `c.receive()`.'],
            udp_open: [['port?', 'host?'], 'A UDP socket (port 0, the default, lets the system choose): `u.send_to(host, port, data)`, `u.packets()`.'],
            poll: [['sockets', 'wait?'], 'Waits up to `wait` seconds until any of the sockets has something to read, and gives those.'],
        },
        types: {
            Socket: {
                doc: 'A TCP server or connection, or a UDP socket. It stays in the isolate that made it.',
                methods: {
                    accept: [['wait?'], 'A server\'s new connections, as a list (empty when none has come); waits up to `wait` seconds first.'],
                    receive: [['wait?'], 'What has arrived, as Bytes (maybe part of a message, maybe nothing); waits up to `wait` seconds first. On UDP, the next packet\'s bytes.'],
                    packets: [['wait?'], 'Every UDP packet that has arrived, as `{data, host, port}`; waits up to `wait` seconds first.'],
                    send: [['data'], 'Sends Bytes or a str: `true`, or `false` once the other side has closed the connection.'],
                    send_to: [['host', 'port', 'data'], 'Sends a UDP packet.'],
                    close: [[], 'Closes the socket.'],
                    is_open: [[], 'Whether the connection is open (`false` once the other side has closed it).'],
                    port: [[], 'The socket\'s own port (useful after port 0).'],
                    peer: [[], 'The other side of a connection, like `"203.0.113.9:52431"`.'],
                },
            },
        },
    },
    audio: {
        doc: 'Sound for games: a Sound holds samples, and each play of one is a Voice, mixed on a thread of its own.',
        functions: {
            stop_all: [[], 'Stops every voice.'],
            set_volume: [['x'], 'The volume of everything (0 to 1, or up to 16 for louder).'],
            device: [[], 'What sound comes out of.'],
        },
        types: {
            Sound: {
                doc: 'Samples to play: from a WAV file, or made by the program.',
                ctor: [['source?', 'rate?', 'channels?'], 'A Sound from a WAV file\'s path or Bytes, or from samples (numbers from -1 to 1, 44100 a second unless `rate` says otherwise; `channels` 2 for stereo). `Sound()` is silence.'],
                methods: {
                    play: [['volume?', 'pan?'], 'Plays it, and gives the Voice (volume 0 to 1; pan -1 left to 1 right).'],
                    loop: [['volume?', 'pan?'], 'Plays it over and over until stopped, and gives the Voice.'],
                    duration: [[], 'Its length, in seconds.'],
                    rate: [[], 'Its samples a second.'],
                    channels: [[], '1 (mono) or 2 (stereo).'],
                    samples: [[], 'Its samples, as a list of numbers from -1 to 1.'],
                    to_wav: [[], 'A 16-bit WAV file of it, as Bytes.'],
                },
            },
            Voice: {
                doc: 'One play of a Sound, from `play()` or `loop()`.',
                methods: {
                    stop: [[], 'Stops it.'],
                    is_playing: [[], 'Whether it is still playing.'],
                    set_volume: [['x'], 'Its volume: 0 to 1, or up to 16 for louder.'],
                    set_pan: [['x'], '-1 left, 0 both sides, 1 right.'],
                    set_speed: [['x'], 'How fast it plays: faster is higher, as on tape; 0 holds it where it is.'],
                },
            },
        },
    },
    gfx: {
        doc: '2D graphics drawn by Lube itself: shapes, images, text in a pixel font, and PNG files. Colors are Numbers, 0xAARRGGBB.',
        functions: {
            window: [['w', 'h', 'title?', 'scale?'], 'Opens the window (one at a time): `w` by `h` pixels, each shown as `scale` by `scale`.'],
            image: [['w', 'h', 'color?'], 'A new Image (transparent, unless given a color).'],
            load_image: [['source'], 'An Image from a PNG file\'s path or Bytes.'],
            rgb: [['r', 'g', 'b'], 'An opaque color.'],
            rgba: [['r', 'g', 'b', 'a'], 'A color with transparency (`a`: 0 transparent to 255 opaque).'],
            color: [['name'], 'A color by name (black, white, red, green, blue, yellow, cyan, magenta, gray, orange, purple, brown, pink, transparent) or `"#rgb"`, `"#rrggbb"`, `"#rrggbbaa"`.'],
            text_size: [['s', 'scale?'], '`[width, height]` of the text in pixels (6 by 10 a letter).'],
            keys: [[], 'The names of the keys, for `win.key_down(name)`.'],
            pad_buttons: [[], 'The names game controllers\' buttons have (`a`, `b`, `x`, `y`, `left_shoulder`, ... `left_trigger`, `right_trigger`), for `pad_down` events and `win.pad(n)`.'],
        },
        types: {
            Image: {
                doc: 'Pixels in memory: drawn on like a window, even with no screen.',
                ctor: [['w', 'h', 'color?'], 'A new Image (transparent, unless given a color).'],
                methods: DRAWING,
            },
            Window: {
                doc: 'An image the screen shows. One window at a time.',
                ctor: [['w', 'h', 'title?', 'scale?'], 'Opens the window: `w` by `h` pixels, each shown as `scale` by `scale`.'],
                methods: {
                    ...DRAWING,
                    is_open: [[], 'Whether the window is still open.'],
                    close: [[], 'Closes the window.'],
                    events: [[], 'What happened since the last frame, as a list of `{kind, ...}`: `key_down` (`key`, `repeat`), `key_up`, `text`, `mouse_move`, `mouse_down`, `mouse_up` (`x`, `y`, `button`), `wheel`, `touch_down`, `touch_move`, `touch_up`, `focus`, `blur`, `close`, and for game controllers `pad_connected`, `pad_disconnected`, `pad_down`, `pad_up` (`pad`, `button`).'],
                    present: [[], 'Shows the frame, then waits for the next (60 a second; see `set_fps`).'],
                    key_down: [['name'], 'Whether the key is held down now.'],
                    mouse: [[], 'The mouse now: `{x, y, left, right, middle}`.'],
                    set_title: [['s'], 'Sets the window\'s title.'],
                    set_fps: [['n'], 'Frames a second for `present()` (0: no waiting).'],
                    set_fullscreen: [['on'], 'Fills the screen with the window (its pixels as large as fit, black around them), or makes it a window again.'],
                    is_fullscreen: [[], 'Whether the window fills the screen.'],
                    show_cursor: [['shown'], 'Shows or hides the mouse\'s arrow over the window.'],
                    pads: [[], 'The numbers of the game controllers connected now.'],
                    pad: [['n'], 'Controller `n` now: `{connected, name}`, a Bool for each button, and the axes `left_x`, `left_y`, `right_x`, `right_y` (-1 to 1), `left_trigger`, `right_trigger` (0 to 1).'],
                },
            },
        },
    },
    mem: {
        doc: 'Raw memory, owned heap Buffers, zero-copy Slices, generation-checked Arenas, and C-compatible Struct layouts. Raw pointer operations require `unsafe { ... }`.',
        functions: {
            ptr_size: [[], 'Size of a native pointer in bytes (4 or 8).'],
            page_size: [[], 'Operating system memory page size in bytes.'],
            endian: [[], 'Host byte order: `"little"` or `"big"`.'],
            null: [[], 'Returns a null `Ptr`.'],
            alloc: [['size'], 'Allocates `size` uninitialized bytes on the C heap and returns an owned `Ptr` (requires `unsafe`).'],
            calloc: [['count', 'size'], 'Allocates zero-initialized memory for `count * size` bytes and returns an owned `Ptr` (requires `unsafe`).'],
            realloc: [['ptr', 'size'], 'Resizes a heap allocation owned by `ptr` to `size` bytes (requires `unsafe`).'],
            from_addr: [['addr'], 'Creates a borrowed `Ptr` from a numeric/`uint64` address (requires `unsafe`).'],
            copy: [['dst', 'src', 'n'], 'Copies `n` non-overlapping bytes from `src` to `dst` (`memcpy`, requires `unsafe`).'],
            move: [['dst', 'src', 'n'], 'Copies `n` possibly overlapping bytes from `src` to `dst` (`memmove`, requires `unsafe`).'],
            set: [['dst', 'byte', 'n'], 'Fills `n` bytes at `dst` with `byte` (`memset`, requires `unsafe`).'],
            zero: [['dst', 'n'], 'Zeros `n` bytes at `dst` (requires `unsafe`).'],
            cmp: [['a', 'b', 'n'], 'Compares `n` bytes at `a` and `b` (`memcmp`, requires `unsafe`).'],
        },
        types: {
            Ptr: {
                doc: 'Raw memory pointer. Dereferencing, arithmetic, and freeing require `unsafe { ... }`; null dereferences and double-frees raise errors.',
                methods: {
                    free: [[], 'Frees an owned heap pointer (requires `unsafe`).'],
                    is_null: [[], 'Whether the pointer is null.'],
                    addr: [[], 'The pointer\'s raw address as a `uint64`.'],
                    offset: [['bytes'], 'Returns a pointer shifted by `bytes` (requires `unsafe`).'],
                    diff: [['other'], 'Signed byte distance `this - other` as an `int64`.'],
                    read_i8: [['off?', 'be?'], 'Reads an `int8` at `off` bytes from the pointer (requires `unsafe`).'],
                    read_u8: [['off?', 'be?'], 'Reads a `uint8` at `off` bytes from the pointer (requires `unsafe`).'],
                    read_i16: [['off?', 'be?'], 'Reads an `int16` at `off` bytes (set `be` true for big-endian; requires `unsafe`).'],
                    read_u16: [['off?', 'be?'], 'Reads a `uint16` at `off` bytes (requires `unsafe`).'],
                    read_i32: [['off?', 'be?'], 'Reads an `int32` at `off` bytes (requires `unsafe`).'],
                    read_u32: [['off?', 'be?'], 'Reads a `uint32` at `off` bytes (requires `unsafe`).'],
                    read_i64: [['off?', 'be?'], 'Reads an `int64` at `off` bytes (requires `unsafe`).'],
                    read_u64: [['off?', 'be?'], 'Reads a `uint64` at `off` bytes (requires `unsafe`).'],
                    read_f32: [['off?', 'be?'], 'Reads an IEEE-754 float32 as a Number (requires `unsafe`).'],
                    read_f64: [['off?', 'be?'], 'Reads an IEEE-754 float64 as a Number (requires `unsafe`).'],
                    read_ptr: [['off?', 'be?'], 'Reads a pointer-sized value as a `Ptr` (requires `unsafe`).'],
                    read_bytes: [['off', 'n'], 'Copies `n` bytes starting at `off` into a `Bytes` value (requires `unsafe`).'],
                    read_cstr: [['off?', 'max?'], 'Reads a NUL-terminated C string starting at `off` (requires `unsafe`).'],
                    write_i8: [['off', 'val', 'be?'], 'Writes an `int8` at `off` bytes (requires `unsafe`).'],
                    write_u8: [['off', 'val', 'be?'], 'Writes a `uint8` at `off` bytes (requires `unsafe`).'],
                    write_i16: [['off', 'val', 'be?'], 'Writes an `int16` at `off` bytes (requires `unsafe`).'],
                    write_u16: [['off', 'val', 'be?'], 'Writes a `uint16` at `off` bytes (requires `unsafe`).'],
                    write_i32: [['off', 'val', 'be?'], 'Writes an `int32` at `off` bytes (requires `unsafe`).'],
                    write_u32: [['off', 'val', 'be?'], 'Writes a `uint32` at `off` bytes (requires `unsafe`).'],
                    write_i64: [['off', 'val', 'be?'], 'Writes an `int64` at `off` bytes (requires `unsafe`).'],
                    write_u64: [['off', 'val', 'be?'], 'Writes a `uint64` at `off` bytes (requires `unsafe`).'],
                    write_f32: [['off', 'val', 'be?'], 'Writes an IEEE-754 float32 at `off` bytes (requires `unsafe`).'],
                    write_f64: [['off', 'val', 'be?'], 'Writes an IEEE-754 float64 at `off` bytes (requires `unsafe`).'],
                    write_ptr: [['off', 'val', 'be?'], 'Writes a `Ptr` address at `off` bytes (requires `unsafe`).'],
                    write_bytes: [['off', 'data'], 'Writes `Bytes`, `str`, `Buffer`, or `Slice` at `off` bytes (requires `unsafe`).'],
                    write_cstr: [['off', 'str'], 'Writes a NUL-terminated string at `off` bytes (requires `unsafe`).'],
                },
            },
            Buffer: {
                doc: 'Safe, bounds-checked, reference-counted mutable byte buffer. Supports `len(b)`, `b[i]`, `b[i] = v`, zero-copy `slice()`, typed reads/writes, and `ptr()` inside `unsafe`.',
                ctor: [['size_or_bytes?'], 'Allocates a zero-filled `Buffer` of `size` bytes, or copies from `Bytes`/`str`.'],
                methods: {
                    slice: [['off', 'len?'], 'Returns a zero-copy `Slice` sub-view keeping this buffer alive.'],
                    get_i8: [['off', 'be?'], 'Bounds-checked `int8` read at `off`.'],
                    get_u8: [['off', 'be?'], 'Bounds-checked `uint8` read at `off`.'],
                    get_i16: [['off', 'be?'], 'Bounds-checked `int16` read at `off`.'],
                    get_u16: [['off', 'be?'], 'Bounds-checked `uint16` read at `off`.'],
                    get_i32: [['off', 'be?'], 'Bounds-checked `int32` read at `off`.'],
                    get_u32: [['off', 'be?'], 'Bounds-checked `uint32` read at `off`.'],
                    get_i64: [['off', 'be?'], 'Bounds-checked `int64` read at `off`.'],
                    get_u64: [['off', 'be?'], 'Bounds-checked `uint64` read at `off`.'],
                    get_f32: [['off', 'be?'], 'Bounds-checked float32 read at `off`.'],
                    get_f64: [['off', 'be?'], 'Bounds-checked float64 read at `off`.'],
                    set_i8: [['off', 'val', 'be?'], 'Bounds-checked `int8` write at `off`.'],
                    set_u8: [['off', 'val', 'be?'], 'Bounds-checked `uint8` write at `off`.'],
                    set_i16: [['off', 'val', 'be?'], 'Bounds-checked `int16` write at `off`.'],
                    set_u16: [['off', 'val', 'be?'], 'Bounds-checked `uint16` write at `off`.'],
                    set_i32: [['off', 'val', 'be?'], 'Bounds-checked `int32` write at `off`.'],
                    set_u32: [['off', 'val', 'be?'], 'Bounds-checked `uint32` write at `off`.'],
                    set_i64: [['off', 'val', 'be?'], 'Bounds-checked `int64` write at `off`.'],
                    set_u64: [['off', 'val', 'be?'], 'Bounds-checked `uint64` write at `off`.'],
                    set_f32: [['off', 'val', 'be?'], 'Bounds-checked float32 write at `off`.'],
                    set_f64: [['off', 'val', 'be?'], 'Bounds-checked float64 write at `off`.'],
                    read_bytes: [['off', 'n'], 'Reads `n` bytes starting at `off` as `Bytes`.'],
                    write_bytes: [['off', 'data'], 'Writes `Bytes`, `str`, `Buffer`, or `Slice` at `off`.'],
                    to_bytes: [[], 'Copies the entire buffer to a `Bytes` value.'],
                    fill: [['byte'], 'Fills every byte with `byte` (0..255).'],
                    zero: [[], 'Zeros every byte in the buffer.'],
                    copy_from: [['src', 'dst_off?', 'src_off?', 'count?'], 'Copies bytes from `src` (`Buffer`, `Slice`, or `Bytes`), returning the byte count copied.'],
                    ptr: [[], 'Returns a borrowed `Ptr` to the buffer\'s data (requires `unsafe`).'],
                },
            },
            Slice: {
                doc: 'Zero-copy, bounds-checked sub-view into a `Buffer` or `Arena` (checks arena generation on access).',
                methods: {
                    slice: [['off', 'len?'], 'Returns a narrower zero-copy `Slice`.'],
                    get_i8: [['off', 'be?'], 'Bounds-checked `int8` read at `off`.'],
                    get_u8: [['off', 'be?'], 'Bounds-checked `uint8` read at `off`.'],
                    get_i16: [['off', 'be?'], 'Bounds-checked `int16` read at `off`.'],
                    get_u16: [['off', 'be?'], 'Bounds-checked `uint16` read at `off`.'],
                    get_i32: [['off', 'be?'], 'Bounds-checked `int32` read at `off`.'],
                    get_u32: [['off', 'be?'], 'Bounds-checked `uint32` read at `off`.'],
                    get_i64: [['off', 'be?'], 'Bounds-checked `int64` read at `off`.'],
                    get_u64: [['off', 'be?'], 'Bounds-checked `uint64` read at `off`.'],
                    get_f32: [['off', 'be?'], 'Bounds-checked float32 read at `off`.'],
                    get_f64: [['off', 'be?'], 'Bounds-checked float64 read at `off`.'],
                    set_i8: [['off', 'val', 'be?'], 'Bounds-checked `int8` write at `off`.'],
                    set_u8: [['off', 'val', 'be?'], 'Bounds-checked `uint8` write at `off`.'],
                    set_i16: [['off', 'val', 'be?'], 'Bounds-checked `int16` write at `off`.'],
                    set_u16: [['off', 'val', 'be?'], 'Bounds-checked `uint16` write at `off`.'],
                    set_i32: [['off', 'val', 'be?'], 'Bounds-checked `int32` write at `off`.'],
                    set_u32: [['off', 'val', 'be?'], 'Bounds-checked `uint32` write at `off`.'],
                    set_i64: [['off', 'val', 'be?'], 'Bounds-checked `int64` write at `off`.'],
                    set_u64: [['off', 'val', 'be?'], 'Bounds-checked `uint64` write at `off`.'],
                    set_f32: [['off', 'val', 'be?'], 'Bounds-checked float32 write at `off`.'],
                    set_f64: [['off', 'val', 'be?'], 'Bounds-checked float64 write at `off`.'],
                    read_bytes: [['off', 'n'], 'Reads `n` bytes starting at `off` as `Bytes`.'],
                    write_bytes: [['off', 'data'], 'Writes `Bytes`, `str`, `Buffer`, or `Slice` at `off`.'],
                    to_bytes: [[], 'Copies the slice to a `Bytes` value.'],
                    fill: [['byte'], 'Fills every byte with `byte` (0..255).'],
                    zero: [[], 'Zeros every byte in the slice.'],
                    copy_from: [['src', 'dst_off?', 'src_off?', 'count?'], 'Copies bytes from `src`, returning the byte count copied.'],
                    ptr: [[], 'Returns a borrowed `Ptr` to the slice\'s data (requires `unsafe`).'],
                },
            },
            Arena: {
                doc: 'Bump allocator with generation tracking: `reset()` invalidates all prior slices and pointers from the arena.',
                ctor: [['chunk_size?'], 'Creates an `Arena` with initial chunk size in bytes (default 65536).'],
                methods: {
                    alloc: [['size', 'align?'], 'Bump-allocates `size` bytes aligned to `align` (power of 2) and returns a `Ptr` (requires `unsafe`).'],
                    slice: [['size', 'align?'], 'Bump-allocates `size` bytes aligned to `align` and returns a safe, generation-checked `Slice`.'],
                    reset: [[], 'Reclaims all arena memory and increments the generation counter (invalidating old views).'],
                    used: [[], 'Total bytes allocated since the last `reset()`.'],
                    capacity: [[], 'Total chunk capacity in bytes.'],
                },
            },
            Struct: {
                doc: 'C-compatible struct layout with ABI alignment and padding (`i8..u64`, `f32`, `f64`, `ptr`, `[T; N]`, nested `Struct`).',
                ctor: [['fields', 'options?'], 'Defines a struct from `[[name, type], ...]` with optional `{packed: true, big_endian: true}`.'],
                methods: {
                    offset: [['field'], 'Byte offset of `field` in the struct.'],
                    pack: [['obj'], 'Packs an Object\'s fields into a new `Buffer`.'],
                    unpack: [['buf', 'off?'], 'Unpacks fields from a `Buffer`, `Slice`, or `Bytes` at `off` into an Object.'],
                    view: [['buf', 'off?'], 'Creates a live zero-copy `StructView` over a `Buffer` or `Slice` at `off`.'],
                    at: [['ptr', 'off?'], 'Creates a `StructView` at a raw `Ptr` + `off` (requires `unsafe`).'],
                },
            },
            StructView: {
                doc: 'Live zero-copy typed view of a `Struct` over a `Buffer`, `Slice`, or raw `Ptr`. Access fields via `v["field"]` or `v.get("field")`.',
                methods: {
                    get: [['field'], 'Reads the typed value of `field`.'],
                    set: [['field', 'value'], 'Writes `value` into `field` in place.'],
                    to_object: [[], 'Copies all fields into a plain Lube Object.'],
                },
            },
        },
    },
    ffi: {
        doc: 'Dynamic C Foreign Function Interface (`dlopen`/`dlsym`/`LoadLibrary`). Opening libraries and invoking C functions require `unsafe { ... }`.',
        functions: {
            open: [['path?'], 'Opens a shared library (`dlopen`/`LoadLibrary`), or the current process\'s symbols when `path` is omitted (requires `unsafe`).'],
            errno: [[], 'Returns the current thread\'s C `errno` as an `int32`.'],
            strerror: [['code'], 'Returns the OS error string for `errno` code `code`.'],
            sizeof: [['type'], 'Size in bytes of a C FFI type (`i8..u64`, `isize`, `usize`, `f32`, `f64`, `ptr`, `cstr`, `bool`).'],
            alignof: [['type'], 'Alignment in bytes of a C FFI type.'],
            cstr: [['str'], 'Allocates a NUL-terminated C string on the heap and returns an owned `Ptr` (free with `.free()`; requires `unsafe`).'],
        },
        types: {
            Lib: {
                doc: 'An open native shared library handle.',
                methods: {
                    sym: [['name'], 'Looks up symbol `name` and returns its address as a `Ptr` (requires `unsafe`).'],
                    fn: [['name', 'ret_type', 'arg_types'], 'Binds C function `name` with signature `(arg_types) -> ret_type`, returning a callable `CFn` (requires `unsafe`).'],
                    close: [[], 'Closes the shared library handle.'],
                },
            },
            CFn: {
                doc: 'A bound native C function.',
                methods: {
                    call: [['a1?', 'a2?', 'a3?', 'a4?', 'a5?', 'a6?', 'a7?', 'a8?'], 'Calls the bound C function with up to 8 arguments (requires `unsafe`).'],
                },
            },
        },
    },
    sys: {
        doc: 'Operating system and POSIX primitives: environment, processes, clocks, filesystem metadata, file descriptors, pipes, poll, shareable memory maps, and signals.',
        functions: {
            env: [['name', 'default?'], 'Reads environment variable `name`, or returns `default` (error if unset and no default).'],
            has_env: [['name'], 'Whether environment variable `name` is set.'],
            set_env: [['name', 'value'], 'Sets environment variable `name` to `value`.'],
            unset_env: [['name'], 'Removes environment variable `name`.'],
            env_all: [[], 'Returns all environment variables as an Object.'],
            cwd: [[], 'Current working directory path.'],
            chdir: [['path'], 'Changes the current working directory to `path`.'],
            pid: [[], 'Current process ID.'],
            ppid: [[], 'Parent process ID.'],
            uid: [[], 'Current user ID.'],
            gid: [[], 'Current group ID.'],
            platform: [[], 'OS name: `"macos"`, `"linux"`, `"windows"`, etc.'],
            arch: [[], 'CPU architecture: `"arm64"`, `"x86_64"`, etc.'],
            hostname: [[], 'Machine hostname.'],
            clock_ns: [[], 'Monotonic clock timestamp in nanoseconds (`int64`).'],
            wall_ns: [[], 'Wall-clock Unix epoch timestamp in nanoseconds (`int64`).'],
            sleep_ns: [['ns'], 'Sleeps for `ns` nanoseconds.'],
            stat: [['path'], 'Filesystem metadata (`size`, `mode`, `uid`, `gid`, `mtime`, `is_file`, `is_dir`, `is_symlink`, ...), following symlinks.'],
            lstat: [['path'], 'Filesystem metadata without following the final symlink.'],
            chmod: [['path', 'mode'], 'Changes file permission bits on `path`.'],
            symlink: [['target', 'link'], 'Creates symbolic link `link` pointing to `target`.'],
            readlink: [['path'], 'Reads the target path of a symbolic link.'],
            realpath: [['path'], 'Resolves canonical absolute path of `path`.'],
            umask: [['mask'], 'Sets process file creation mask and returns the previous mask.'],
            isatty: [['fd'], 'Whether file descriptor number or `Fd` refers to a terminal.'],
            open_fd: [['path', 'flags', 'mode?'], 'Opens a low-level OS file descriptor `Fd` with `sys.O_*` flags and optional permissions (default `0644`).'],
            fd_from_raw: [['fd', 'owned?'], 'Wraps a raw OS file descriptor integer into an `Fd` (requires `unsafe`).'],
            pipe: [[], 'Creates an OS pipe, returning `[read_fd, write_fd]`.'],
            poll: [['fds', 'timeout_ms?'], 'Waits for readiness on a list of `Fd`s (or `{fd, events}` specs) up to `timeout_ms` ms (`-1` waits forever).'],
            run: [['argv', 'options?'], 'Runs subprocess `argv` to completion; returns `{status, stdout, stderr}`. Options: `{cwd, env, stdin}`.'],
            spawn: [['argv', 'options?'], 'Starts subprocess `argv` with piped stdio, returning a `Process`. Options: `{cwd, env}`.'],
            mmap: [['size'], 'Creates an anonymous shared memory mapping of `size` bytes (shareable across isolates).'],
            mmap_file: [['path', 'mode?'], 'Memory-maps a file (`mode`: `"r"` or `"rw"`). Shareable across isolates.'],
            kill: [['pid', 'sig?'], 'Sends signal `sig` (default `SIGTERM`) to process `pid`.'],
            signal_trap: [['sig'], 'Installs an async-signal-safe trap counter for signal `sig`.'],
            signal_poll: [['sig'], 'Returns and resets the number of times trapped signal `sig` has been delivered.'],
        },
        types: {
            Fd: {
                doc: 'Low-level OS file descriptor. Automatically closed when dropped if owned.',
                methods: {
                    read: [['n'], 'Reads up to `n` bytes from the descriptor as `Bytes`.'],
                    write: [['data'], 'Writes `Bytes` or `str`, returning the number of bytes written.'],
                    seek: [['offset', 'whence?'], 'Seeks to `offset` relative to `whence` (`SEEK_SET`, `SEEK_CUR`, `SEEK_END`).'],
                    sync: [[], 'Flushes descriptor data to disk (`fsync`).'],
                    truncate: [['size'], 'Resizes the file to `size` bytes (`ftruncate`).'],
                    dup: [[], 'Duplicates the file descriptor (`dup`).'],
                    close: [[], 'Closes the file descriptor.'],
                },
            },
            Process: {
                doc: 'A running child process started with `sys.spawn()`.',
                methods: {
                    write: [['data'], 'Writes `Bytes` or `str` to the child\'s stdin.'],
                    close_stdin: [[], 'Closes the child\'s stdin pipe (signals EOF).'],
                    read: [['n?'], 'Reads from the child\'s stdout (up to `n` bytes, or until EOF if omitted).'],
                    read_err: [['n?'], 'Reads from the child\'s stderr (up to `n` bytes, or until EOF if omitted).'],
                    wait: [[], 'Waits for the child to exit and returns its exit status.'],
                    poll: [[], 'Non-blocking check: returns exit status if finished, or `-1` if still running.'],
                    kill: [['sig?'], 'Sends signal `sig` (default `SIGTERM`) to the child process.'],
                },
            },
            Mmap: {
                doc: 'Memory-mapped region (`sys.mmap` or `sys.mmap_file`). Shareable across isolates; supports `len(m)`, `m[i]`, `m[i] = v`.',
                methods: {
                    read_bytes: [['off', 'n'], 'Reads `n` bytes at `off` as `Bytes`.'],
                    write_bytes: [['off', 'data'], 'Writes `Bytes` or `str` at `off`.'],
                    get_u32: [['off'], 'Reads a `uint32` at `off`.'],
                    set_u32: [['off', 'val'], 'Writes a `uint32` at `off`.'],
                    get_i64: [['off'], 'Reads an `int64` at `off`.'],
                    set_i64: [['off', 'val'], 'Writes an `int64` at `off`.'],
                    sync: [[], 'Flushes dirty pages to disk (`msync`).'],
                    close: [[], 'Unmaps the memory region.'],
                    ptr: [[], 'Returns a raw `Ptr` to the mapping (requires `unsafe`).'],
                },
            },
        },
    },
    sync: {
        doc: 'Shared-memory concurrency primitives across isolates: lock-free atomics, mutexes, read-write locks, condition variables, wait groups, barriers, and shared byte buffers.',
        functions: {
            fence: [[], 'Full sequential-consistency memory barrier (`__atomic_thread_fence`).'],
            yield: [[], 'Hints the OS scheduler to yield the current thread.'],
        },
        types: {
            AtomicInt: {
                doc: 'Lock-free 64-bit signed atomic integer, shareable across isolates.',
                ctor: [['init?'], 'Creates an `AtomicInt` initialized to `init` (default 0).'],
                methods: {
                    load: [[], 'Atomically reads the current `int64` value.'],
                    store: [['val'], 'Atomically stores `val`.'],
                    add: [['delta'], 'Atomically adds `delta` and returns the previous `int64` value.'],
                    sub: [['delta'], 'Atomically subtracts `delta` and returns the previous `int64` value.'],
                    swap: [['val'], 'Atomically replaces the value with `val` and returns the previous value.'],
                    cas: [['expected', 'desired'], 'Compare-and-swap: stores `desired` if equal to `expected`, returning `Bool`.'],
                    band: [['mask'], 'Atomically applies bitwise AND with `mask` and returns the previous value.'],
                    bor: [['mask'], 'Atomically applies bitwise OR with `mask` and returns the previous value.'],
                    bxor: [['mask'], 'Atomically applies bitwise XOR with `mask` and returns the previous value.'],
                    min: [['val'], 'Atomically updates to `min(current, val)` and returns the previous value.'],
                    max: [['val'], 'Atomically updates to `max(current, val)` and returns the previous value.'],
                },
            },
            AtomicBool: {
                doc: 'Lock-free atomic boolean, shareable across isolates.',
                ctor: [['init?'], 'Creates an `AtomicBool` initialized to `init` (default `false`).'],
                methods: {
                    load: [[], 'Atomically reads the `Bool` value.'],
                    store: [['val'], 'Atomically stores `val`.'],
                    swap: [['val'], 'Atomically replaces the value and returns the previous `Bool`.'],
                    cas: [['expected', 'desired'], 'Compare-and-swap returning whether the exchange succeeded.'],
                },
            },
            Mutex: {
                doc: 'Mutual-exclusion lock, shareable across isolates.',
                ctor: [[], 'Creates an unlocked `Mutex`.'],
                methods: {
                    lock: [[], 'Acquires the mutex (blocking until available).'],
                    try_lock: [[], 'Attempts to acquire the mutex without blocking, returning `Bool`.'],
                    unlock: [[], 'Releases the mutex.'],
                    with: [['fn'], 'Locks the mutex, runs `fn()`, and always unlocks (even on error), returning `fn()`\'s result.'],
                },
            },
            RwLock: {
                doc: 'Reader-writer lock allowing concurrent readers or a single exclusive writer, shareable across isolates.',
                ctor: [[], 'Creates an unlocked `RwLock`.'],
                methods: {
                    read_lock: [[], 'Acquires a shared read lock.'],
                    read_unlock: [[], 'Releases a shared read lock.'],
                    write_lock: [[], 'Acquires an exclusive write lock.'],
                    write_unlock: [[], 'Releases an exclusive write lock.'],
                    with_read: [['fn'], 'Runs `fn()` under a read lock and always unlocks.'],
                    with_write: [['fn'], 'Runs `fn()` under an exclusive write lock and always unlocks.'],
                },
            },
            CondVar: {
                doc: 'Condition variable paired with a `Mutex`, shareable across isolates.',
                ctor: [[], 'Creates a `CondVar`.'],
                methods: {
                    wait: [['mutex'], 'Atomically releases `mutex`, sleeps until notified, and re-acquires `mutex`.'],
                    notify_one: [[], 'Wakes one waiting isolate.'],
                    notify_all: [[], 'Wakes all waiting isolates.'],
                },
            },
            WaitGroup: {
                doc: 'Counter barrier for waiting until a group of isolates finish, shareable across isolates.',
                ctor: [['count?'], 'Creates a `WaitGroup` with initial count (default 0).'],
                methods: {
                    add: [['delta'], 'Adds `delta` to the counter.'],
                    done: [[], 'Decrements the counter by 1, waking waiters when it reaches 0.'],
                    wait: [[], 'Blocks until the counter reaches 0.'],
                },
            },
            Barrier: {
                doc: 'Reusable rendezvous barrier for `n` isolates, shareable across isolates.',
                ctor: [['n'], 'Creates a `Barrier` that waits until `n` isolates arrive.'],
                methods: {
                    wait: [[], 'Blocks until all `n` isolates arrive; returns `true` to one leader isolate and `false` to the rest.'],
                },
            },
            SharedBuf: {
                doc: 'Mutable byte buffer shared directly across isolates (zero-copy). Supports `len(b)`, `b[i]`, `b[i] = v`, atomic word operations, and `ptr()` inside `unsafe`.',
                ctor: [['size'], 'Allocates a zero-filled `SharedBuf` of `size` bytes.'],
                methods: {
                    read_bytes: [['off', 'n'], 'Reads `n` bytes at `off` as `Bytes`.'],
                    write_bytes: [['off', 'data'], 'Writes `Bytes` or `str` at `off`.'],
                    atomic_load_i64: [['off'], 'Atomically loads an 8-byte aligned `int64` at `off`.'],
                    atomic_store_i64: [['off', 'val'], 'Atomically stores an 8-byte aligned `int64` at `off`.'],
                    atomic_add_i64: [['off', 'delta'], 'Atomically adds `delta` to an 8-byte aligned `int64` at `off` and returns the previous value.'],
                    atomic_cas_i64: [['off', 'expected', 'desired'], 'Atomically compares and swaps an 8-byte aligned `int64` at `off`.'],
                    atomic_load_u32: [['off'], 'Atomically loads a 4-byte aligned `uint32` at `off`.'],
                    atomic_store_u32: [['off', 'val'], 'Atomically stores a 4-byte aligned `uint32` at `off`.'],
                    atomic_add_u32: [['off', 'delta'], 'Atomically adds `delta` to a 4-byte aligned `uint32` at `off` and returns the previous value.'],
                    ptr: [[], 'Returns a raw `Ptr` to the shared buffer (requires `unsafe`).'],
                },
            },
        },
    },
    json: {
        doc: 'JSON: text to Lube\'s own values and back. Objects, lists, text, Numbers and Bools are the same in both; JSON\'s null is `json.null()`.',
        functions: {
            parse: [['text', 'options?'], 'The value that JSON text (or `Bytes`) holds. `{comments: true}` also takes `//` and `/* */` comments and a comma after the last item. Text that isn\'t JSON is an error that says the line and column.'],
            stringify: [['value', 'indent?'], 'The JSON text for `value`: on one line, or with `indent` (0 to 16) spaces for each level. A value JSON can\'t hold (a function, `Bytes`, `INF`) is an error that says where it is.'],
            null: [[], 'JSON\'s null, a value of type `Null`: `x == json.null()` finds it, and it is written back as `null`.'],
        },
        types: {
            Null: { doc: 'JSON\'s null, which Lube has no value of its own for. Made by `json.null()` and by `json.parse()`.', methods: {} },
        },
    },
    gfx3d: {
        doc: 'Built-in 3D software rendering engine targeting `gfx.Window` and `gfx.Image`: 3D math (`Vec3`, `Mat4`), cameras, mesh primitives, Wavefront `.obj` loading, and Z-buffered perspective-correct rasterization.',
        functions: {
            vec3: [['x?', 'y?', 'z?'], 'Creates a `Vec3(x, y, z)` (0 args -> `(0,0,0)`, 1 Number -> `(s,s,s)`, or `[x, y, z]`).'],
            mat4: [['elements?'], 'Creates a `Mat4` (identity with no argument, or from a 16-Number row-major list or `Mat4`).'],
            identity: [[], 'Returns the 4x4 identity `Mat4`.'],
            translate: [[['vec'], ['x', 'y', 'z']], 'Returns a 4x4 translation `Mat4`.'],
            scale: [[['factor_or_vec'], ['x', 'y', 'z']], 'Returns a 4x4 uniform or non-uniform scaling `Mat4`.'],
            rotate_x: [['radians'], 'Returns a 4x4 rotation `Mat4` around the X axis.'],
            rotate_y: [['radians'], 'Returns a 4x4 rotation `Mat4` around the Y axis.'],
            rotate_z: [['radians'], 'Returns a 4x4 rotation `Mat4` around the Z axis.'],
            rotate_axis: [['axis', 'radians'], 'Returns a 4x4 rotation `Mat4` around an arbitrary non-zero 3D axis.'],
            trs: [['pos', 'rot_xyz', 'scale'], 'Builds a combined `Translate * RotateZ * RotateY * RotateX * Scale` model `Mat4`.'],
            look_at: [['eye', 'target', 'up?'], 'Builds a right-handed view `Mat4` looking from `eye` toward `target`.'],
            perspective: [['fov_y', 'aspect', 'near', 'far'], 'Builds a right-handed perspective projection `Mat4`.'],
            ortho: [['left', 'right', 'bottom', 'top', 'near', 'far'], 'Builds a right-handed orthographic projection `Mat4`.'],
            camera: [['options?'], 'Creates a 3D `Camera` (`{pos, target, up, fov, near, far, ortho, size}`).'],
            mesh: [['vertices', 'indices?'], 'Creates a custom `Mesh` from vertex lists or `{pos, normal?, uv?, color?}` objects.'],
            cube: [['size?'], 'Creates a centered cube `Mesh` (default size `1.0`) with normals and UVs.'],
            plane: [['width?', 'depth?', 'subdiv_x?', 'subdiv_z?'], 'Creates a subdivided XZ ground plane `Mesh`.'],
            sphere: [['radius?', 'segments?', 'rings?'], 'Creates a UV sphere `Mesh` (default radius `0.5`, 24 segments, 16 rings).'],
            cylinder: [['radius?', 'height?', 'segments?', 'capped?'], 'Creates a Y-aligned cylinder `Mesh` with optional top/bottom caps.'],
            parse_obj: [['text', 'flip_v?'], 'Parses Wavefront `.obj` source text into a `Mesh` (`flip_v` defaults to `true`).'],
            load_obj: [['path', 'flip_v?'], 'Loads a Wavefront `.obj` file from `path` into a `Mesh`.'],
            renderer: [[[], ['width', 'height']], 'Creates a Z-buffered software 3D `Renderer` (auto-resizes to target `Window`/`Image`).'],
        },
        types: {
            Vec3: {
                doc: '3D vector `(x, y, z)` supporting `+`, `-`, `*`, `/`, `-v`, `==`, `!=`, `.x`/`.y`/`.z`, and `v[0..2]`.',
                ctor: [['x?', 'y?', 'z?'], 'Creates a `Vec3`.'],
                methods: {
                    dot: [['other'], 'Dot product with `other` (`Vec3` or `[x, y, z]`).'],
                    cross: [['other'], 'Cross product with `other`, as a new `Vec3`.'],
                    length: [[], 'Euclidean length of the vector.'],
                    length_sq: [[], 'Squared length of the vector.'],
                    normalize: [[], 'Unit-length `Vec3` (or `(0, 0, 0)` if zero).'],
                    distance: [['other'], 'Euclidean distance to `other`.'],
                    lerp: [['other', 't'], 'Linearly interpolates toward `other` by `t`.'],
                    reflect: [['normal'], 'Reflects the vector across `normal`.'],
                    to_list: [[], 'Returns `[x, y, z]`.'],
                },
            },
            Mat4: {
                doc: '4x4 transformation matrix supporting `Mat4 * Mat4`, `Mat4 * Vec3`, `m[row, col]`, `==`, and `!=`.',
                ctor: [['elements?'], 'Creates an identity `Mat4` or initializes from 16 row-major Numbers.'],
                methods: {
                    at: [['row', 'col'], 'Element at `row` (`0..3`) and `col` (`0..3`).'],
                    to_list: [[], 'Returns a 16-element row-major list of Numbers.'],
                    transpose: [[], 'Returns the transposed `Mat4`.'],
                    inverse: [[], 'Returns the inverse `Mat4` (raises an error if singular).'],
                    transform_point: [['point'], 'Transforms a 3D point (`w = 1`, with perspective divide).'],
                    transform_dir: [['dir'], 'Transforms a 3D direction vector (`w = 0`, upper-left 3x3).'],
                },
            },
            Camera: {
                doc: 'Perspective or orthographic 3D camera with orbit, FPS movement, and screen projection helpers.',
                ctor: [['options?'], 'Creates a `Camera` (`{pos, target, up, fov, near, far, ortho, size}`).'],
                methods: {
                    look_at: [['pos', 'target', 'up?'], 'Updates camera position, target, and optional up vector.'],
                    set_pos: [['pos'], 'Sets camera world position.'],
                    set_target: [['target'], 'Sets camera look-at target.'],
                    set_perspective: [['fov', 'near?', 'far?'], 'Switches camera to perspective projection mode.'],
                    set_ortho: [['size', 'near?', 'far?'], 'Switches camera to orthographic projection mode (`size` is vertical half-extent).'],
                    orbit: [['yaw', 'pitch', 'distance', 'target?'], 'Positions camera on an orbit sphere around `target`.'],
                    forward: [[], 'Normalized forward view direction `Vec3`.'],
                    right: [[], 'Normalized right camera axis `Vec3`.'],
                    move_fps: [['forward', 'right', 'up?'], 'Translates camera and target along camera-relative axes.'],
                    rotate_fps: [['dyaw', 'dpitch'], 'Rotates camera look direction by yaw and clamped pitch deltas.'],
                    view_matrix: [[], 'Returns the camera view `Mat4`.'],
                    proj_matrix: [['aspect'], 'Returns the camera projection `Mat4` for `width / height` aspect ratio.'],
                    project: [['point', 'width', 'height'], 'Projects a 3D world point to `{x, y, depth, visible}` screen pixels.'],
                    unproject: [['x', 'y', 'depth', 'width', 'height'], 'Unprojects screen `(x, y)` and `[0..1]` `depth` back into world `Vec3`.'],
                },
            },
            Mesh: {
                doc: 'Indexed 3D triangle mesh with positions, normals, UVs, and vertex colors.',
                ctor: [['vertices', 'indices?'], 'Creates a `Mesh` from vertices and optional triangle indices.'],
                methods: {
                    bounds: [[], 'Axis-aligned bounding box `{min, max, center, size}` of `Vec3`s.'],
                    compute_normals: [[], 'Recomputes area-weighted smooth vertex normals in place.'],
                    transform: [['mat4'], 'Returns a new `Mesh` with positions and normals transformed by `mat4`.'],
                    merge: [['other'], 'Returns a new `Mesh` combining `self` and `other`.'],
                },
            },
            Renderer: {
                doc: 'Depth-buffered software 3D rasterizer drawing onto `gfx.Window` and `gfx.Image`.',
                ctor: [[[], ['width', 'height']], 'Creates a `Renderer` with optional initial depth buffer dimensions.'],
                methods: {
                    clear: [['target', 'color?'], 'Clears `target` (`gfx.Window` or `gfx.Image`) pixels and resets the depth buffer.'],
                    clear_depth: [[[], ['width', 'height']], 'Resets only the depth buffer (optionally resizing to `width, height`).'],
                    depth_at: [['x', 'y'], 'Normalized depth `[0..1]` at pixel `(x, y)` (`1.0` if untouched).'],
                    set_ambient: [[['intensity'], ['r', 'g', 'b']], 'Sets ambient light intensity or RGB components.'],
                    clear_lights: [[], 'Removes all active lights.'],
                    set_light: [['dir', 'intensity?', 'color?'], 'Replaces lights with a single directional light (`dir` points toward the light).'],
                    add_dir_light: [['dir', 'intensity?', 'color?'], 'Adds a directional light (up to 8 total lights).'],
                    add_point_light: [['pos', 'intensity?', 'color?', 'range?'], 'Adds a point light with smooth distance falloff up to `range`.'],
                    set_fog: [['color', 'near', 'far'], 'Enables linear distance fog between `near` and `far` world units.'],
                    clear_fog: [[], 'Disables distance fog.'],
                    begin_shadow_pass: [['dir', 'center?', 'radius?', 'size?', 'bias?'], 'Starts a directional orthographic shadow map pass (`size` 16..4096, default 512) with 2x2 PCF soft filtering.'],
                    draw_shadow: [['mesh', 'transform?'], 'Renders `mesh` into the active shadow depth map.'],
                    clear_shadows: [[], 'Disables active shadow mapping.'],
                    draw_mesh: [['target', 'mesh', 'camera', 'options?'], 'Renders `mesh` onto `target` (`{transform, color, texture, normal_map, normal_strength, specular_map, bilinear, wrap, mode, cull, depth_test, depth_write, specular, shininess, sss, sss_color, receive_shadows}`).'],
                    draw_line_3d: [['target', 'camera', 'p0', 'p1', 'color', 'depth_test?'], 'Draws a 3D world-space line clipped to the camera frustum onto `target`.'],
                },
            },
        },
    },
};

// Signatures for a table of [params, doc] (functions or methods).
function signatures(table, prefix = '') {
    const out = {};
    for (const [name, [params, doc]] of Object.entries(table)) {
        const lists = Array.isArray(params[0]) ? params : [params];
        out[name] = { name, signatures: lists.map((p) => signature(prefix + name, p)), doc };
    }
    return out;
}

module.exports = { KEYWORDS, TYPES, CONSTANTS, BUILTINS, BYTES_METHODS, TYPE_METHODS, TYPE_PROPERTIES, PLUGINS, signature, signatures };
