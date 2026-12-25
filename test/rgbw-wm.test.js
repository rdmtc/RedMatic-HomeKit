/* #163: HM-LC-RGBW-WM has one COLOR datapoint (0…199 hue, 200 white) and no
   saturation. After a white - from HomeKit (saturation < 10 %) or reported by
   the CCU - the module wrote 200 for every following colour: the Hue setter
   saw the saturation that white had left at 0, the Saturation setter re-sent
   the stored COLOR 200 and never stored the new saturation. Colour after white
   must come back as the colour, in both orders HomeKit may write the two
   characteristics. */

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fixtures = require('./helpers/fixtures');
const {createHarness, tick} = require('./helpers/harness');

// 120° on the device's 0…199 wheel; one step is 1.8°, HomeKit's Hue has a minStep of 1
const GREEN = 66;

async function setup(type = 'HM-LC-RGBW-WM', color) {
    const ccu = fixtures.ccuFor(type);
    const dp = `BidCos-RF.${ccu.address}:2.COLOR`;
    if (color !== undefined) {
        ccu.values[dp] = {value: color, stable: true};
    }

    const h = createHarness(ccu);
    await h.create();
    await tick();
    const acc = h.bridgeConfig.bridge.bridgedAccessories.find((a) => a.displayName === type);
    assert.ok(acc, JSON.stringify(h.services()));
    const bulb = acc.getService(h.hap.Service.Lightbulb);
    const {Hue, Saturation} = h.hap.Characteristic;

    const write = (characteristic, value) =>
        new Promise((resolve, reject) => {
            bulb.getCharacteristic(characteristic).emit('set', value, (e) => (e ? reject(e) : resolve()));
        });
    /** the COLOR values written since the last call */
    let seen = 0;
    const written = () => {
        const calls = ccu.setCalls.slice(seen).filter((c) => c.datapoint === 'COLOR');
        seen = ccu.setCalls.length;
        for (const c of calls) {
            assert.equal(c.channel, ccu.address + ':2');
        }

        return calls.map((c) => c.value);
    };

    return {
        ccu,
        h,
        dp,
        written,
        hue: () => bulb.getCharacteristic(Hue).value,
        saturation: () => bulb.getCharacteristic(Saturation).value,
        setHue: (v) => write(Hue, v),
        setSaturation: (v) => write(Saturation, v),
        /** the CCU confirms the last COLOR write with an event, as the device does */
        echo() {
            const last = ccu.setCalls.filter((c) => c.datapoint === 'COLOR').at(-1);
            ccu.emitValue(dp, last.value);
        },
    };
}

test('HM-LC-RGBW-WM: white reported by the CCU, then Hue 120° → Saturation 100 % ends green (#163)', async () => {
    const d = await setup();
    d.ccu.emitValue(d.dp, 200);
    assert.equal(d.saturation(), 0);
    await d.setHue(120);
    await d.setSaturation(100);
    assert.equal(d.written().at(-1), GREEN);
    d.h.cleanup();
});

test('HM-LC-RGBW-WM: white reported by the CCU, then Saturation 100 % → Hue 120° ends green (#163)', async () => {
    const d = await setup();
    d.ccu.emitValue(d.dp, 200);
    await d.setSaturation(100);
    await d.setHue(120);
    assert.equal(d.written().at(-1), GREEN);
    d.h.cleanup();
});

test('HM-LC-RGBW-WM: colour → white from HomeKit → colour again, both orders, with the CCU echoing (#163)', async () => {
    for (const order of ['hue-first', 'saturation-first']) {
        const d = await setup('HM-LC-RGBW-WM', 160); // 289.4°
        assert.equal(d.saturation(), 100);
        assert.ok(Math.abs(d.hue() - 289) < 2, 'hue from the CCU: ' + d.hue());

        // the picker passes the inner circle: white
        await d.setHue(289);
        await d.setSaturation(5);
        assert.equal(d.written().at(-1), 200, 'saturation < 10 % is white');
        d.echo();
        assert.equal(d.saturation(), 0);
        assert.ok(d.hue() <= 360 && Math.abs(d.hue() - 289) < 2, 'white keeps the last hue, not 361.8: ' + d.hue());

        // back to a strong colour
        if (order === 'hue-first') {
            await d.setHue(120);
            await d.setSaturation(100);
        } else {
            await d.setSaturation(100);
            const back = d.written();
            assert.deepEqual(back, [160], 'saturation up from white writes the last hue, not 200');
            await d.setHue(120);
        }

        assert.equal(d.written().at(-1), GREEN, order);
        d.echo();
        assert.equal(d.saturation(), 100, order);
        assert.ok(Math.abs(d.hue() - 120) < 2, order + ': ' + d.hue());

        // and further colours keep working
        await d.setHue(0);
        await d.setHue(240);
        assert.deepEqual(d.written(), [0, 133], order);
        d.h.cleanup();
    }
});

test('HM-LC-RGBW-WM: white from HomeKit (saturation < 10 %) still writes 200, both orders', async () => {
    for (const first of ['hue', 'saturation']) {
        const d = await setup('HM-LC-RGBW-WM', GREEN);
        if (first === 'hue') {
            await d.setHue(30);
            await d.setSaturation(4);
        } else {
            await d.setSaturation(4);
            await d.setHue(30);
        }

        assert.equal(d.written().at(-1), 200, first);
        d.h.cleanup();
    }
});

test('HM-LC-RGBW-WM: the CCU’s own reports', async () => {
    const d = await setup();
    d.ccu.emitValue(d.dp, 100);
    assert.ok(Math.abs(d.hue() - 180.9) < 0.1, String(d.hue()));
    assert.equal(d.saturation(), 100);
    d.ccu.emitValue(d.dp, 0);
    assert.equal(d.hue(), 0);
    d.ccu.emitValue(d.dp, 199);
    assert.equal(d.hue(), 360);
    d.ccu.emitValue(d.dp, 200);
    assert.equal(d.hue(), 360, 'white: the hue stays');
    assert.equal(d.saturation(), 0);
    assert.ok(!d.h.node.logged.debug.some((line) => /clamp .* Hue /.test(line[0])), 'no 361.8° hue to clamp');
    // a colour set in the CCU after white is shown as that colour
    d.ccu.emitValue(d.dp, GREEN);
    assert.equal(d.saturation(), 100);
    assert.ok(Math.abs(d.hue() - 120) < 2);
    d.h.cleanup();
});

test('HM-LC-RGBW-WM: hues are written as whole COLOR values within 0…199', async () => {
    const d = await setup('HM-LC-RGBW-WM', GREEN);
    await d.setHue(0);
    await d.setHue(359);
    await d.setHue(360);
    assert.deepEqual(d.written(), [0, 198, 199]);
    d.h.cleanup();
});

test('HB-UNI-RGB-LED-CTRL (alias of the module): colour after white works too (#163)', async () => {
    const d = await setup('HB-UNI-RGB-LED-CTRL');
    d.ccu.emitValue(d.dp, 200);
    await d.setHue(120);
    await d.setSaturation(100);
    assert.equal(d.written().at(-1), GREEN);
    d.h.cleanup();
});
