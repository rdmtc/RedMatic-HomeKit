const Accessory = require('./lib/accessory');

/* HM-LC-RGBW-WM (and HB-UNI-RGB-LED-CTRL, an alias): one COLOR datapoint,
   0…199 the hue wheel, 200 white. HomeKit sends Hue and Saturation as two
   characteristics; the device has no saturation, so a saturation below 10 %
   means white and anything else the hue. The last real hue is kept apart from
   the white value, so a colour chosen after white is written as that colour
   and not as 200 again (#163). */

const WHITE = 200;
const WHITE_BELOW = 10;
const hueFactor = 360 / 199;

const isWhite = (color) => color >= WHITE;
const colorOfHue = (hue) => Math.min(199, Math.max(0, Math.round(hue / hueFactor)));

module.exports = class HmLcRgbw extends Accessory {
    init(config, node) {
        const {bridgeConfig, ccu} = node;
        const {hap} = bridgeConfig;

        let valueBrightness = 0;
        let valueColor = WHITE;
        let valueHue = 0;
        let valueSaturation = 0;

        const service = this.addService('Lightbulb', config.name);

        service
            .get('On', config.deviceAddress + ':1.LEVEL', (value) => {
                valueBrightness = value;
                return value > 0;
            })
            .set('On', config.deviceAddress + ':1.LEVEL', (value) => {
                if (!valueBrightness || !value) {
                    return value ? 1 : 0;
                }

                return valueBrightness / 100;
            })

            .get('Brightness', config.deviceAddress + ':1.LEVEL', (value) => {
                valueBrightness = value * 100;
                return value * 100;
            })
            .set('Brightness', config.deviceAddress + ':1.LEVEL', (value) => {
                valueBrightness = value;
                return value / 100;
            })

            .get('Hue', config.deviceAddress + ':2.COLOR', (value) => {
                valueColor = value;
                if (isWhite(value)) {
                    // white: the hue stays the last real one, only the saturation drops
                    valueSaturation = 0;
                } else {
                    valueHue = value * hueFactor;
                    valueSaturation = 100;
                }

                service.update('Saturation', valueSaturation);
                return valueHue;
            })
            .set('Hue', config.deviceAddress + ':2.COLOR', (value) => {
                valueHue = value;
                valueColor = valueSaturation < WHITE_BELOW ? WHITE : colorOfHue(value);
                return valueColor;
            })

            .get('Saturation', (callback) => {
                valueSaturation = isWhite(valueColor) ? 0 : 100;
                callback(null, valueSaturation);
            })
            .set('Saturation', (value, callback) => {
                const wasWhite = valueSaturation < WHITE_BELOW || isWhite(valueColor);
                valueSaturation = value;
                if (value < WHITE_BELOW) {
                    valueColor = WHITE;
                } else if (wasWhite) {
                    // back from white: the last hue, not 200
                    valueColor = colorOfHue(valueHue);
                }

                ccu.setValue(config.iface, config.description.ADDRESS + ':2', 'COLOR', valueColor)
                    .then(() => {
                        callback();
                    })
                    .catch(() => {
                        callback(new hap.HapStatusError(hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE));
                    });
            });
    }
};
