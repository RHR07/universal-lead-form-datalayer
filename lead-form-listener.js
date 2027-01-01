/*!
 * Universal Lead Form Datalayer by RHR
 * Version 1.0.5 | Apache License 2.0
 *
 * Loaded by the Google Tag Manager template of the same name. Watches the
 * forms chosen in the tag and pushes one dataLayer event per successful lead.
 * It makes no network requests.
 */
(function (window, document) {
  'use strict';

  var config = window.rhrLeadFormConfig;
  if (!config || window.rhrLeadFormLoaded) return;
  window.rhrLeadFormLoaded = true;

  var forms = config.forms || {};
  var thankYouUrls = config.thankYouUrls || {};
  var PENDING_KEY = 'rhr_lead_form_pending';
  var PENDING_MAX_AGE = 10 * 60 * 1000;
  var DEDUPE_WINDOW = 3000;
  var REDIRECT_WAIT = 5000;
  var SUBMIT_MAX_AGE = 60 * 1000;
  var EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  var snapshots = new WeakMap();
  var lastPush = {};

  function log() {
    if (!config.debug || !window.console) return;
    console.log.apply(console, ['[Lead Form Datalayer]'].concat([].slice.call(arguments)));
  }

  function clean(value) {
    if (value === null || value === undefined) return '';
    if (Array.isArray(value)) value = value.join(' ');
    if (typeof value === 'object') return '';
    return String(value).replace(/\s+/g, ' ').trim();
  }

  function text(root, selector) {
    var el = root && root.querySelector(selector);
    return el ? clean(el.textContent) : '';
  }

  function inputValue(form, name) {
    var el = form.querySelector('input[name="' + name + '"]');
    return el ? clean(el.value) : '';
  }

  function find(root, selector) {
    try {
      return [].slice.call(root.querySelectorAll(selector));
    } catch (e) {
      log('Invalid CSS selector:', selector);
      return [];
    }
  }

  function matches(el, selector) {
    try {
      return !!selector && el.matches(selector);
    } catch (e) {
      return false;
    }
  }

  // The selector may point to the form itself or to an element around it.
  function isInside(el, selector) {
    try {
      return !!selector && !!el.closest(selector);
    } catch (e) {
      log('Invalid CSS selector:', selector);
      return false;
    }
  }

  /* ---------- Reading the visitor's details ---------- */

  function readFields(form) {
    var fields = [];
    [].slice.call(form.elements || []).forEach(function (el) {
      var type = (el.type || '').toLowerCase();
      var autocomplete = (el.getAttribute('autocomplete') || '').toLowerCase();
      if (/^(hidden|password|file|submit|button|reset|image|checkbox|radio|fieldset|textarea)$/.test(type)) return;
      if (/\bcc-/.test(autocomplete)) return;
      var value = clean(el.value);
      if (!value || value.length > 200) return;
      var label = el.labels && el.labels[0] ? clean(el.labels[0].textContent) : '';
      fields.push({
        type: type,
        autocomplete: autocomplete,
        name: el.name || el.id || '',
        label: [label, el.getAttribute('placeholder') || '', el.getAttribute('aria-label') || '']
          .filter(function (part) { return part && part.length < 60; }).join(' | '),
        value: value
      });
    });
    return fields;
  }

  function fromObject(object) {
    return Object.keys(object || {}).map(function (key) {
      return { name: key, value: clean(object[key]) };
    });
  }

  function fromList(list) {
    return [].slice.call(list || []).map(function (item) {
      return { name: item.name || '', label: item.label || '', value: clean(item.value) };
    });
  }

  // "form_fields[firstName]" and "0-1/first_name" both become "... first name".
  function words(value) {
    return ' ' + String(value || '')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim() + ' ';
  }

  var NOT_A_PERSON = / (company|business|organi[sz]ation|user|login|event|product|project|pet|file|card|domain|school|brand|campaign) ?name | company | business | username /;

  function classify(field) {
    var type = field.type || '';
    var auto = ' ' + (field.autocomplete || '') + ' ';
    var name = words(field.name);
    var label = words(field.label);
    var value = field.value;

    if (EMAIL.test(value)) return 'email';
    if (type === 'email') return '';

    var digits = value.replace(/\D/g, '').length;
    var phoneLike = digits >= 7 && digits <= 15 && /^[\d\s()+.\-\/x]+$/i.test(value);
    if (phoneLike && (type === 'tel' || / tel(-national)? /.test(auto))) return 'phone';

    if (/ given-name /.test(auto)) return 'first_name';
    if (/ family-name /.test(auto)) return 'last_name';

    var keys = [name, label];
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      if (phoneLike && / (phone|telephone|tel|mobile|cell|whatsapp|phonenumber|mobilephone|contact number)( |\d)/.test(key)) return 'phone';
      if (/ (zip|zipcode|postcode|postal|postalcode)( |$)/.test(key)) return 'postal_code';
      if (NOT_A_PERSON.test(key)) return '';
      if (/ (first name|firstname|fname|given name|forename) | first $/.test(key)) return 'first_name';
      if (/ (last name|lastname|lname|surname|family name) | last $/.test(key)) return 'last_name';
      if (/ (street|address line 1|address1) |^ address $/.test(key)) return 'street';
      if (/ (city|town|suburb) /.test(key)) return 'city';
      if (/ (state|province|region|county) /.test(key)) return 'region';
      if (/ country /.test(key) && /[a-z]/i.test(value)) return 'country';
      if (/ (name|fullname|names|yourname) (\d+ )?$/.test(key) || / (full|your|contact) name /.test(key)) return 'full_name';
    }
    if (/ name /.test(auto)) return 'full_name';
    return '';
  }

  function formatPhone(value) {
    var raw = value.replace(/(ext|x).*$/i, '');
    var digits = raw.replace(/\D/g, '');
    var code = String(config.countryCode || '').replace(/\D/g, '');
    if (/^\s*\+/.test(raw)) return '+' + digits.replace(new RegExp('^(' + (code || '\\d{0}') + ')0(?=\\d{9,})'), '$1');
    if (/^00/.test(digits)) return '+' + digits.slice(2);
    if (!code) return digits;
    if (digits.indexOf(code) === 0 && digits.length > 10) return '+' + digits;
    return '+' + code + (code === '39' ? digits : digits.replace(/^0+/, ''));
  }

  function buildUserData(fields) {
    var found = {};
    (fields || []).forEach(function (field) {
      if (!field.value) return;
      var kind = classify(field);
      if (kind && !found[kind]) found[kind] = field.value;
    });

    if (found.full_name && !found.first_name) {
      var parts = found.full_name.split(' ');
      found.first_name = parts.shift();
      if (!found.last_name && parts.length) found.last_name = parts.join(' ');
    }

    var user = {};
    var address = {};
    if (found.email) user.email = found.email.toLowerCase();
    if (found.phone) user.phone_number = formatPhone(found.phone);
    ['first_name', 'last_name', 'street', 'city', 'region', 'postal_code', 'country'].forEach(function (key) {
      if (found[key]) address[key] = found[key];
    });
    if (Object.keys(address).length) user.address = address;
    return Object.keys(user).length ? user : null;
  }

  function sha256(value) {
    return window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)).then(function (buffer) {
      return [].map.call(new Uint8Array(buffer), function (byte) {
        return ('0' + byte.toString(16)).slice(-2);
      }).join('');
    });
  }

  function hashUserData(user) {
    if (!window.crypto || !window.crypto.subtle || !window.TextEncoder) {
      log('Hashing needs HTTPS, so user_data was left out.');
      return Promise.resolve(null);
    }
    var result = {};
    var jobs = [];
    function add(target, key, value) {
      if (!value) return;
      jobs.push(sha256(value.toLowerCase()).then(function (hash) { target[key] = hash; }));
    }
    add(result, 'sha256_email_address', user.email);
    add(result, 'sha256_phone_number', user.phone_number);
    if (user.address) {
      result.address = {};
      add(result.address, 'sha256_first_name', user.address.first_name);
      add(result.address, 'sha256_last_name', user.address.last_name);
      add(result.address, 'sha256_street', user.address.street);
      ['city', 'region', 'postal_code', 'country'].forEach(function (key) {
        if (user.address[key]) result.address[key] = user.address[key];
      });
    }
    return Promise.all(jobs).then(function () { return result; });
  }

  function mayUseUserData() {
    if (config.userData === 'none') return false;
    if (!config.requireConsent) return true;
    try {
      return window.rhrLeadFormConsent() === true;
    } catch (e) {
      return false;
    }
  }

  /* ---------- Sending the lead ---------- */

  function pushLead(lead, userData) {
    var layer = window[config.dataLayerName] = window[config.dataLayerName] || [];
    var event = {};
    Object.keys(config.parameters || {}).forEach(function (key) {
      event[key] = config.parameters[key];
    });
    event.event = config.eventName;
    event.event_id = 'lead.' + Date.now() + '.' + Math.random().toString(36).slice(2, 12);
    event.form_type = lead.type;
    event.form_id = lead.id || undefined;
    event.form_name = lead.name || undefined;
    if (userData) {
      // Clears the previous visitor details so that old and new values never mix.
      layer.push({ user_data: null });
      event.user_data = userData;
    } else {
      delete event.user_data;
    }
    layer.push(event);
    log('Lead sent:', lead.type, lead.id);
  }

  function sendLead(lead) {
    lead.id = clean(lead.id);
    lead.name = clean(lead.name);
    var key = lead.type + '|' + lead.id;
    var now = Date.now();
    if (lastPush[key] && now - lastPush[key] < DEDUPE_WINDOW) return;
    lastPush[key] = now;
    unconfirmed = null;
    clearPending();

    var userData = mayUseUserData() ? buildUserData(lead.fields) : null;
    if (userData && config.userData === 'hashed') {
      hashUserData(userData).then(function (hashed) {
        pushLead(lead, hashed);
      }, function () {
        pushLead(lead, null);
      });
      return;
    }
    pushLead(lead, userData);
  }

  function sendFromForm(form, type, extra) {
    extra = extra || {};
    var info = identify(form) || {};
    var saved = snapshots.get(form);
    var lead = {
      type: type,
      id: extra.id || info.id,
      name: extra.name || info.name,
      fields: (saved ? saved.fields : readFields(form)).concat(extra.fields || [])
    };
    if (thankYouUrls[type]) {
      sendOnThankYouPage(lead);
    } else {
      sendLead(lead);
    }
  }

  // The form was sent and a thank-you page is set, so that page sends the lead.
  // If no new page opens, the lead is sent here so that it is not lost.
  function sendOnThankYouPage(lead) {
    var time = Date.now();
    var stored = savePending({ info: lead, fields: lead.fields, time: time }, true);
    if (!stored) return sendLead(lead);
    unconfirmed = null;
    waiting = true;
    log('Lead waits for the thank-you page:', lead.type, clean(lead.id));
    setTimeout(function () {
      var pending = readPending();
      waiting = false;
      if (pending && pending.time === time) sendLead(lead);
    }, REDIRECT_WAIT);
  }

  /* ---------- Recognising forms in the page ---------- */

  function identify(form) {
    if (!form || !form.matches) return null;
    var holder;
    if (forms.contact_form_7 && form.matches('.wpcf7-form')) {
      return { type: 'contact_form_7', id: inputValue(form, '_wpcf7'), name: form.getAttribute('aria-label') };
    }
    if (forms.elementor && form.matches('.elementor-form')) {
      return { type: 'elementor', id: inputValue(form, 'form_id'), name: form.getAttribute('name') };
    }
    if (forms.gravity_forms && /^gform_\d+$/.test(form.id)) {
      holder = form.closest('.gform_wrapper');
      return { type: 'gravity_forms', id: form.id.slice(6), name: text(holder, '.gform_title') };
    }
    if (forms.wpforms && form.matches('.wpforms-form')) {
      return { type: 'wpforms', id: form.getAttribute('data-formid'), name: text(form, '.wpforms-title') };
    }
    if (forms.fluent_forms && form.matches('.frm-fluent-form')) {
      return { type: 'fluent_forms', id: form.getAttribute('data-form_id'), name: form.getAttribute('data-name') };
    }
    if (forms.formidable_forms && form.matches('.frm-show-form')) {
      return { type: 'formidable_forms', id: inputValue(form, 'form_id'), name: text(form, '.frm_form_title') };
    }
    if (forms.forminator && form.matches('.forminator-custom-form')) {
      return { type: 'forminator', id: inputValue(form, 'form_id') || form.getAttribute('data-form-id'), name: '' };
    }
    if (forms.webflow && form.closest('.w-form')) {
      return { type: 'webflow', id: form.id, name: form.getAttribute('data-name') || form.getAttribute('name') };
    }
    if (config.otherForm && isInside(form, config.otherForm)) {
      return { type: 'other', id: form.id, name: form.getAttribute('name') };
    }
    return null;
  }

  function takeSnapshot(form) {
    var info = identify(form);
    if (!info) return;
    var snapshot = { info: info, form: form, fields: readFields(form), time: Date.now() };
    snapshots.set(form, snapshot);
    if (info.type === 'other') lastOther = snapshot;
    if (info.type === 'webflow') lastWebflow = snapshot;
    if (info.type === 'gravity_forms') lastGravity[info.id] = snapshot;
    // These forms always report success themselves, so a click alone is not stored.
    if (/^(elementor|contact_form_7|fluent_forms)$/.test(info.type)) return;
    // A sent lead is already waiting for its thank-you page.
    if (waiting) return;
    if (thankYouUrls[info.type] || /^(gravity_forms|wpforms|formidable_forms|other)$/.test(info.type)) {
      if (savePending(snapshot, false)) unconfirmed = snapshot;
    }
  }

  // The button was pressed, but the form was not sent.
  function dropUnconfirmed() {
    if (!unconfirmed) return;
    unconfirmed = null;
    clearPending();
  }

  var unconfirmed = null;
  var waiting = false;

  var lastOther = null;
  var lastWebflow = null;
  var lastGravity = {};

  document.addEventListener('submit', function (event) {
    takeSnapshot(event.target);
  }, true);

  // Some plugins send the form without a submit event, so the button counts too.
  document.addEventListener('click', function (event) {
    var button = event.target && event.target.closest &&
      event.target.closest('button, input[type="submit"], input[type="image"], input[type="button"]');
    if (button && button.form && button.type !== 'reset') takeSnapshot(button.form);
  }, true);

  // The browser refused to send the form because a field is not valid.
  document.addEventListener('invalid', function (event) {
    var form = event.target && event.target.form;
    if (unconfirmed && form === unconfirmed.form && !form.noValidate) dropUnconfirmed();
  }, true);

  // The visitor is still filling in the form, so it was not sent yet.
  document.addEventListener('input', function (event) {
    if (unconfirmed && event.isTrusted && event.target.form === unconfirmed.form) dropUnconfirmed();
  }, true);

  // The page closes long after the button was pressed, or with an error in the form.
  window.addEventListener('pagehide', function () {
    if (!unconfirmed) return;
    var tooOld = Date.now() - unconfirmed.time > SUBMIT_MAX_AGE;
    if (tooOld || find(unconfirmed.form, '[aria-invalid="true"]').some(isVisible)) dropUnconfirmed();
  });

  /* ---------- Forms that load a new page after sending ---------- */

  function savePending(snapshot, confirmed) {
    try {
      window.sessionStorage.setItem(PENDING_KEY, JSON.stringify({
        type: snapshot.info.type,
        id: clean(snapshot.info.id),
        name: clean(snapshot.info.name),
        fields: mayUseUserData() ? snapshot.fields : [],
        time: snapshot.time,
        confirmed: confirmed
      }));
      return true;
    } catch (e) {
      return false; // Storage is blocked.
    }
  }

  function clearPending() {
    try {
      window.sessionStorage.removeItem(PENDING_KEY);
    } catch (e) { /* Storage is blocked. */ }
  }

  function readPending() {
    try {
      var pending = JSON.parse(window.sessionStorage.getItem(PENDING_KEY));
      if (pending && Date.now() - pending.time < PENDING_MAX_AGE) return pending;
    } catch (e) { /* Storage is blocked or empty. */ }
    clearPending();
    return null;
  }

  function checkPreviousPage() {
    var pending = readPending();
    if (!pending) return;
    var success = {
      gravity_forms: '#gform_confirmation_message_' + pending.id + ', #gform_confirmation_wrapper_' + pending.id,
      wpforms: '.wpforms-confirmation-container, .wpforms-confirmation-container-full',
      formidable_forms: '.frm_message',
      other: config.otherSuccess
    }[pending.type];
    var thankYouUrl = thankYouUrls[pending.type];
    var onThankYouPage = thankYouUrl && window.location.href.indexOf(thankYouUrl) > -1;
    if (onThankYouPage || (success && find(document, success).some(isVisible))) {
      sendLead(pending);
      return;
    }
    // The same form is shown again, so the previous page did not send it.
    if (!pending.confirmed && find(document, 'form').some(function (form) {
      var info = identify(form);
      return info && info.type === pending.type && clean(info.id) === pending.id;
    })) clearPending();
  }

  /* ---------- Success messages that appear in the page ---------- */

  function isVisible(el) {
    for (var node = el; node && node.nodeType === 1; node = node.parentElement) {
      var style = window.getComputedStyle(node);
      if (style.display === 'none' || (node === el && style.visibility === 'hidden')) return false;
    }
    return document.documentElement.contains(el);
  }

  function watchMessages() {
    var visible = new WeakMap();
    var timer = null;

    function newlyVisible(selector, first) {
      return find(document, selector).filter(function (el) {
        var now = isVisible(el);
        var before = visible.get(el);
        visible.set(el, now);
        return now && !before && !first;
      });
    }

    function check(first) {
      timer = null;
      if (forms.gravity_forms) {
        newlyVisible('[id^="gform_confirmation_message_"], [id^="gform_confirmation_wrapper_"]', first).forEach(function (el) {
          sendGravity(el.id.replace(/\D+/g, ''));
        });
      }
      if (forms.webflow) {
        newlyVisible('.w-form-done', first).forEach(function (el) {
          if (lastWebflow && el.closest('.w-form') === lastWebflow.form.closest('.w-form')) {
            sendFromForm(lastWebflow.form, 'webflow');
            lastWebflow = null;
          }
        });
      }
      if (config.otherForm && config.otherSuccess && newlyVisible(config.otherSuccess, first).length && lastOther) {
        sendFromForm(lastOther.form, 'other');
        lastOther = null;
      }
    }

    check(true);
    new MutationObserver(function () {
      if (!timer) timer = setTimeout(check, 100);
    }).observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'hidden']
    });
  }

  function sendGravity(id) {
    var saved = lastGravity[id];
    if (!saved) return;
    delete lastGravity[id];
    sendLead({ type: 'gravity_forms', id: id, name: saved.info.name, fields: saved.fields });
  }

  /* ---------- WordPress plugins ---------- */

  function waitFor(test, callback) {
    var tries = 0;
    (function look() {
      var value = test();
      if (value) return callback(value);
      if (++tries < 120) setTimeout(look, 250);
    })();
  }

  if (forms.contact_form_7) {
    document.addEventListener('wpcf7mailsent', function (event) {
      var detail = event.detail || {};
      var form = event.target.matches('form') ? event.target : event.target.querySelector('form');
      if (!form) return;
      sendFromForm(form, 'contact_form_7', { id: detail.contactFormId, fields: fromList(detail.inputs) });
    });
  }

  function asForm(target, selector) {
    var el = target && target.jquery ? target[0] : target;
    if (!el || !el.matches) return null;
    if (el.matches(selector)) return el;
    return el.querySelector(selector);
  }

  function bindJQuery($) {
    var doc = $(document);
    if (forms.elementor) {
      doc.on('submit_success', function (event) {
        if (matches(event.target, '.elementor-form')) sendFromForm(event.target, 'elementor');
      });
    }
    if (forms.gravity_forms) {
      doc.on('gform_confirmation_loaded', function (event, id) {
        sendGravity(id);
      });
    }
    if (forms.wpforms) {
      doc.on('wpformsAjaxSubmitSuccess wpformsAjaxSubmitSuccessRedirect', function (event) {
        var form = asForm(event.target, '.wpforms-form');
        if (form) sendFromForm(form, 'wpforms');
      });
    }
    if (forms.fluent_forms) {
      doc.on('fluentform_submission_success', function (event, data) {
        var form = asForm(data && data.form, 'form.frm-fluent-form') ||
          (matches(event.target, 'form.frm-fluent-form') ? event.target : null);
        if (form) sendFromForm(form, 'fluent_forms');
      });
    }
    if (forms.formidable_forms) {
      doc.on('frmFormComplete', function (event, target) {
        var form = asForm(target, 'form.frm-show-form') || asForm(event.target, 'form.frm-show-form');
        if (form) sendFromForm(form, 'formidable_forms');
      });
    }
    if (forms.forminator) {
      doc.on('forminator:form:submit:success', function (event) {
        var form = asForm(event.target, '.forminator-custom-form');
        if (form) sendFromForm(form, 'forminator');
      });
    }
    if (forms.ninja_forms) {
      doc.on('nfFormSubmitResponse', function (event, result, id) {
        var response = (result && result.response) || {};
        var data = response.data || {};
        if (response.errors && Object.keys(response.errors).length) return;
        var fields = Object.keys(data.fields || {}).map(function (key) {
          var field = data.fields[key] || {};
          return { name: field.key, label: field.label, value: clean(field.value) };
        });
        sendLead({
          type: 'ninja_forms',
          id: data.form_id || (result && result.id) || id,
          name: data.settings && data.settings.title,
          fields: fields
        });
      });
    }
  }

  if (forms.elementor || forms.gravity_forms || forms.wpforms || forms.fluent_forms ||
      forms.formidable_forms || forms.forminator || forms.ninja_forms) {
    waitFor(function () { return window.jQuery; }, bindJQuery);
  }

  /* ---------- Embedded forms and booking widgets ---------- */

  function fromHost(event, hosts) {
    var host = '';
    try {
      host = new URL(event.origin).hostname;
    } catch (e) {
      return false;
    }
    return hosts.some(function (allowed) {
      return host === allowed || host.slice(-allowed.length - 1) === '.' + allowed;
    });
  }

  function sourceFrame(event) {
    return find(document, 'iframe').filter(function (frame) {
      return event.source && frame.contentWindow === event.source;
    })[0] || null;
  }

  function framePath(frame) {
    try {
      return new URL(frame.src).pathname.replace(/^\/+|\/+$/g, '');
    } catch (e) {
      return '';
    }
  }

  function parse(value) {
    if (typeof value !== 'string') return value;
    try {
      return JSON.parse(value);
    } catch (e) {
      return value;
    }
  }

  var hubspotValues = {};
  var highLevelContacts = {};

  function onHubSpot(data) {
    if (data.type !== 'hsFormCallback') return;
    if (data.eventName === 'onFormSubmit' && Array.isArray(data.data)) {
      hubspotValues[data.id] = fromList(data.data);
    }
    if (data.eventName === 'onFormSubmitted') {
      var values = data.data && data.data.submissionValues;
      sendLead({
        type: 'hubspot',
        id: data.id,
        fields: fromObject(values).concat(hubspotValues[data.id] || [])
      });
      delete hubspotValues[data.id];
    }
  }

  function onHighLevel(event, data) {
    var frame = sourceFrame(event);
    var path = framePath(frame);
    var ownDomain = /(^|\/)widget\/(form|survey|quiz|booking|bookings|group)\//.test(path);
    if (!fromHost(event, ['leadconnectorhq.com', 'msgsndr.com', 'gohighlevel.com']) && !ownDomain) return;

    var action = Array.isArray(data) ? data[0] : '';
    var id = path.split('/').pop() || (frame && frame.getAttribute('data-form-id')) || '';
    if (action === 'set-sticky-contacts' && data[1] === '_ud') {
      // Contact details only. The submission itself is the next message.
      highLevelContacts[id] = fromObject(parse(data[2]));
      return;
    }
    var submitted = action === 'set-sticky-contacts' && String(data[1]).indexOf('embedded_iframe_') === 0;
    if (!submitted && action !== 'msgsndr-booking-complete') return;
    setTimeout(function () {
      sendLead({
        type: 'gohighlevel',
        id: id,
        name: frame && frame.getAttribute('data-form-name'),
        fields: highLevelContacts[id]
      });
    }, highLevelContacts[id] ? 0 : 400);
  }

  window.addEventListener('message', function (event) {
    var data = parse(event.data);
    if (!data || typeof data !== 'object') return;

    if (forms.hubspot) onHubSpot(data);
    if (forms.gohighlevel && Array.isArray(data)) onHighLevel(event, data);

    if (forms.typeform && data.type === 'form-submit' && fromHost(event, ['typeform.com'])) {
      sendLead({ type: 'typeform', id: data.formId });
    }
    if (forms.jotform && data.action === 'submission-completed' &&
        fromHost(event, ['jotform.com', 'jotform.eu', 'jotform.pro', 'jotform.me'])) {
      sendLead({ type: 'jotform', id: data.formID });
    }
    if (forms.tally && data.event === 'Tally.FormSubmitted' && fromHost(event, ['tally.so'])) {
      var payload = data.payload || {};
      sendLead({
        type: 'tally',
        id: payload.formId,
        name: payload.formName,
        fields: (payload.fields || []).map(function (field) {
          return { label: field.title, value: clean(field.answer && field.answer.value) };
        })
      });
    }
    if (forms.calendly && data.event === 'calendly.event_scheduled' && fromHost(event, ['calendly.com'])) {
      sendLead({ type: 'calendly', id: framePath(sourceFrame(event)) });
    }
  });

  if (forms.hubspot) {
    window.addEventListener('hs-form-event:on-submission:success', function (event) {
      var api = window.HubSpotFormsV4 || window.HubspotFormsV4;
      var form = api && api.getFormFromEvent ? api.getFormFromEvent(event) : null;
      var lead = { type: 'hubspot', id: event.detail && event.detail.formId, fields: [] };
      if (!form) return sendLead(lead);
      if (form.getFormId) lead.id = form.getFormId();
      if (!form.getFormFieldValues) return sendLead(lead);
      Promise.resolve(form.getFormFieldValues()).then(function (values) {
        lead.fields = fromList(values);
        sendLead(lead);
      }, function () {
        sendLead(lead);
      });
    });
  }

  if (forms.marketo) {
    waitFor(function () { return window.MktoForms2 && window.MktoForms2.whenReady; }, function () {
      window.MktoForms2.whenReady(function (form) {
        form.onSuccess(function (values) {
          sendLead({ type: 'marketo', id: form.getId(), fields: fromObject(values) });
        });
      });
    });
  }

  if (forms.klaviyo) {
    var klaviyoSent = {};
    window.addEventListener('klaviyoForms', function (event) {
      var detail = event.detail || {};
      if (detail.type !== 'submit' || klaviyoSent[detail.formId]) return;
      klaviyoSent[detail.formId] = true;
      sendLead({ type: 'klaviyo', id: detail.formId, fields: fromObject(detail.metaData) });
    });
  }

  /* ---------- Start ---------- */

  function start() {
    checkPreviousPage();
    if (forms.gravity_forms || forms.webflow || (config.otherForm && config.otherSuccess)) watchMessages();
    log('Ready.');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})(window, document);
