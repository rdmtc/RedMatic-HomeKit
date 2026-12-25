/* The service of an HmIP switch output whose type is chosen in the editor
   (HmIP-FSM, HmIP-PSM, HmIP-PS and their aliases), shared by the output's
   first virtual receiver and the opt-in second and third (#329).

   `plain` is the type the module created without a subtype identifier in
   3.3.0 (FSM: Switch; PSM, PS: Outlet); every other type gets the type as
   subtype identifier. This keeps the subtypes, and so the pairings, as they
   were (D-4). `onPlain(service)` adds what only the plain service has
   (OutletInUse on the PSM). */

function addSwitchOutput(acc, {type, plain, dp, name, onPlain}) {
    switch (type) {
        case 'ValveIrrigation':
        // intentional fallthrough
        case 'Valve': {
            const service = acc.addService('Valve', name, type);

            service.update('ValveType', type === 'ValveIrrigation' ? 1 : 0);

            service
                .get('Active', dp, (val) => (val ? 1 : 0))
                .get('InUse', dp, (val) => (val ? 1 : 0))
                .set('Active', dp, (val) => {
                    service.update('InUse', val);
                    return Boolean(val);
                });
            return service;
        }

        case 'Lightbulb':
        case 'Fan':
        case 'Switch':
        case 'Outlet':
            if (type !== plain) {
                return acc.addService(type, name, type).get('On', dp).set('On', dp);
            }

        // intentional fallthrough
        default: {
            const service = acc.addService(plain, name).get('On', dp).set('On', dp);
            if (typeof onPlain === 'function') {
                onPlain(service);
            }

            return service;
        }
    }
}

/**
 * The three virtual receivers of one output (`first` … first + 2): the first
 * unless unchecked in the editor, the others opt-in; an unpublished receiver
 * keeps its subtype number. `add(index, name, isFirst)` creates the service;
 * `name` is the channel's name for the second and third receiver and
 * undefined for the first, whose module keeps the name it always used.
 */
function eachReceiver(acc, ccu, first, add) {
    const {ADDRESS} = acc.config.description;
    for (let index = first; index <= first + 2; index++) {
        const isFirst = index === first;
        if (!acc.receiverOn(index, isFirst)) {
            acc.skipService();
            continue;
        }

        add(index, isFirst ? undefined : ccu.channelNames[ADDRESS + ':' + index], isFirst);
    }
}

module.exports = {addSwitchOutput, eachReceiver};
