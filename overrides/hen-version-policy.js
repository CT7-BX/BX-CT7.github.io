function isGoldHENVersionAllowed(value) {
    if (typeof value !== 'string' || !Object.prototype.hasOwnProperty.call(GOLDHEN_VERSIONS, value)) return false;
    var fw = parseFloat(getPs4FwVersion());
    if (fw >= 14.02) return value === 'GHv2.4b18.14' || value === 'GHv2.4b18.13';
    if (fw > 13.00) return value === 'GHv2.4b18.14' || value === 'GHv2.4b18.13' || value === 'GHv2.4b18.12';
    return true;
}

function bxRefreshGoldHENPath() {
    var selected = storage.session.getString('payload_path', null);
    if (user.currentJbFlavor === 'GoldHEN' && (!selected || selected.indexOf(HEN_BASE_PATH) === 0)) GoldHEN();
}

function setGoldHENVer(value) {
    if (!isGoldHENVersionAllowed(value)) {
        alert('Esta versão do GoldHEN não é compatível com a seleção atual. Usando a versão padrão.');
        value = GOLDHEN_DEFAULT;
    }
    storage.set('GHVer', value);
    var radio = document.querySelector('input[name="goldhen"][value="' + value + '"]');
    if (radio) radio.checked = true;
    bxRefreshGoldHENPath();
}

function loadGoldHENVer() {
    var value = storage.getString('GHVer', GOLDHEN_DEFAULT);
    if (!isGoldHENVersionAllowed(value)) value = GOLDHEN_DEFAULT;
    storage.set('GHVer', value);
    var radio = document.querySelector('input[name="goldhen"][value="' + value + '"]');
    if (radio) radio.checked = true;
    bxRefreshGoldHENPath();
    if (getPs4FwVersion() === '14.02' && user.currentJbFlavor !== 'GoldHEN') {
        var selected = storage.session.getString('payload_path', null);
        if (!selected || selected.indexOf(HEN_BASE_PATH) === 0) chooseHEN();
    }
}
