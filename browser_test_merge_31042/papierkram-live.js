/* Papierkram API v1: isolated optional live connection for locally saved orders. */
(() => {
  'use strict';
  const CONFIG_KEY = 'sehviaPapierkramLiveConfigV1';
  const CACHE_KEY = 'sehviaPapierkramLiveCacheV1';
  const STATUS_KEY = 'sehviaPapierkramLiveStatusV1';
  const REPORT_KEY = 'sehviaPapierkramSyncReportV1';
  const MASTER_KEY = 'sehviaCustomerMastersV1';
  const CUSTOMER_SEQUENCE_KEY = 'sehviaCustomerSequenceV1';
  const INVOICE_SEQUENCE_KEY = 'sehviaInvoiceSequenceV1';
  const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch { return fallback; } };
  const write = (key, value) => localStorage.setItem(key, JSON.stringify(value));
  const config = () => read(CONFIG_KEY, { subdomain: '', token: '', autoTransfer: false });
  const normalizedName = value => String(value || '').trim().toLocaleLowerCase('de').replace(/\s+/g, ' ');
  const numberParts = (value, prefix) => { const match = String(value || '').trim().match(new RegExp('^' + prefix + '-(\\d{1,9})$', 'i')); return match ? Number(match[1]) : null; };
  const nextNumber = (values, prefix, fallback) => prefix + '-' + String(values.reduce((max, value) => Math.max(max, numberParts(value, prefix) || 0), fallback - 1) + 1).padStart(5, '0');

  const pendingNative = new Map();
  window.sehviaPapierkramNativeResult = (id, status, body, reason) => {
    const pending = pendingNative.get(id);
    if (!pending) return;
    pendingNative.delete(id);
    clearTimeout(pending.timer);
    pending.resolve({ status: Number(status), body, reason });
  };
  const validSubdomain = value => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(value);
  async function request(method, path, payload) {
    if (localStorage.getItem('sehviaDemoModeV1') === '1') throw new Error('Demo-Modus: Papierkram-Übertragungen sind gesperrt.');
    try {
      const code=localStorage.getItem('sehviaLicenseCodeV1')||'',parts=code.trim().split('.');
      if(parts.length!==3||parts[0]!=='SV1')throw new Error('Lizenz fehlt.');
      const licence=await window.SehViaLicense.verify(code);
      if(!licence?.licenseId||!licence?.business)throw new Error('Lizenz ungültig.');
      const key=await crypto.subtle.importKey('jwk',window.SehViaLicense.publicKey,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
      const signature=Uint8Array.from(atob(parts[2].replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-parts[2].length%4)%4)),letter=>letter.charCodeAt(0));
      if(!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,signature,new TextEncoder().encode(parts[1])))throw new Error('Signatur ungültig.');
    } catch {
      window.SehViaDeployment?.openWizard(true);
      throw new Error('Für Papierkram ist eine gültig signierte SehVia-PRO-Lizenz erforderlich.');
    }
    if (localStorage.getItem('sehviaAccountingModeV1') && localStorage.getItem('sehviaAccountingModeV1') !== 'papierkram') throw new Error('Papierkram ist im gewählten Buchhaltungsmodus deaktiviert.');
    const { subdomain, token } = config();
    if (!validSubdomain(subdomain) || !token || /[\r\n]/.test(token)) throw new Error('Papierkram-Subdomain oder API-Token fehlt bzw. ist ungültig.');
    if (!/^\/(?:contact\/companies|income\/(?:invoices|payment_terms))(?:\/[0-9]+(?:\/deliver)?)?(?:\?[a-z0-9_=&]+)?$/.test(path)) throw new Error('Ungültiger Papierkram-API-Pfad.');
    const endpoint = method + ' /api/v1' + path;
    let result;
    if (/SehViaAndroid\//.test(window.navigator?.userAgent || '') && typeof window.AndroidBridge?.papierkramRequest !== 'function') {
      throw new Error('Die native Papierkram-Bridge fehlt in dieser Android-App. Bitte die aktuelle APK installieren.');
    }
    if (window.AndroidBridge?.papierkramRequest) {
      const id = 'pk-' + Date.now() + '-' + Math.random().toString(36).slice(2);
      result = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pendingNative.delete(id); reject(new Error('Zeitüberschreitung bei Papierkram.')); }, 20000);
        pendingNative.set(id, { resolve, timer });
        try { window.AndroidBridge.papierkramRequest(id, subdomain, token, method, path, payload == null ? '' : JSON.stringify(payload)); }
        catch (error) { clearTimeout(timer); pendingNative.delete(id); reject(error); }
      });
    } else {
      const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 18000);
      try {
        const response = await fetch('https://' + subdomain + '.papierkram.de/api/v1' + path, {
          method, headers: { Accept: 'application/json', Authorization: 'Bearer ' + token, ...(payload == null ? {} : { 'Content-Type': 'application/json' }) },
          body: payload == null ? undefined : JSON.stringify(payload), signal: controller.signal, cache: 'no-store'
        });
        result = { status: response.status, body: await response.text() };
      } finally { clearTimeout(timer); }
    }
    let data;
    try { data = result.body ? JSON.parse(result.body) : null; }
    catch {
      if (result.status >= 200 && result.status < 300 && path.endsWith('/deliver')) return null;
      if (result.status) throw new Error('Papierkram HTTP ' + result.status + (result.reason ? ' ' + result.reason : '') + ' bei ' + endpoint + ': ' + (String(result.body || '').trim().startsWith('<') ? 'Antwort ist kein gültiges JSON.' : String(result.body || 'Antwort ist kein gültiges JSON.').trim().slice(0, 180)));
      throw new Error('Papierkram Netzwerkfehler bei ' + endpoint + ': Antwort ist kein gültiges JSON.');
    }
    if (!result.status) throw new Error('Papierkram Netzwerkfehler bei ' + endpoint + ': ' + String(data?.message || 'Keine HTTP-Antwort erhalten.'));
    if (result.status < 200 || result.status >= 300) throw new Error('Papierkram HTTP ' + result.status + (result.reason ? ' ' + result.reason : '') + ' bei ' + endpoint + ': ' + String(data?.message || data?.error_type || 'Verbindung fehlgeschlagen.'));
    return data;
  }
  async function allPages(path) {
    const entries = [];
    for (let page = 1; page <= 1000; page++) {
      const data = await request('GET', path + '?page=' + page + '&page_size=100');
      if (!Array.isArray(data?.entries)) throw new Error('Papierkram-Liste hat kein gültiges entries-Feld.');
      entries.push(...data.entries);
      if (!data.has_more) return entries;
    }
    throw new Error('Papierkram-Liste ist größer als die geprüfte Seitengrenze.');
  }
  const masters = () => window.sehviaStorageService?window.sehviaStorageService.getCustomersSync():read(MASTER_KEY, []);
  const writeMasters = value => window.sehviaStorageService?window.sehviaStorageService.saveCustomers(value):Promise.resolve(write(MASTER_KEY,value));
  const orderFields = order => order?.data?.fields || {};
  const customerName = fields => [fields.firstName, fields.lastName].filter(Boolean).join(' ').trim();
  const identityCompatible = (fields, company) => {
    if (fields.email && company.email && normalizedName(fields.email) !== normalizedName(company.email)) return false;
    if (fields.postalCode && company.postal_zip && String(fields.postalCode).trim() !== String(company.postal_zip).trim()) return false;
    return true;
  };
  const normalizedStreet = value => normalizedName(value).replace(/[.,]/g, '').replace(/\s+/g, ' ');
  const normalizedPhone = value => { const digits = String(value || '').replace(/\D/g, ''); return digits.startsWith('0049') ? '0' + digits.slice(4) : digits.startsWith('49') ? '0' + digits.slice(2) : digits; };
  const masterKey = master => String(master.id || master.customerNo || '');
  function matchingEvidence(master, company) {
    const matches = [], number = String(master.customerNo || '').trim().toUpperCase(), email = normalizedName(master.email), phone = normalizedPhone(master.phone);
    if (/^K-\d+$/i.test(number) && number === String(company.customer_no || '').trim().toUpperCase()) matches.push('Kundennummer');
    if (email && email === normalizedName(company.email)) matches.push('E-Mail');
    if (master.street && master.postalCode && normalizedStreet([master.street, master.houseNo].filter(Boolean).join(' ')) === normalizedStreet(company.postal_street) && String(master.postalCode).trim() === String(company.postal_zip || '').trim()) matches.push('Adresse');
    if (phone && phone === normalizedPhone(company.phone)) matches.push('Telefon');
    return matches;
  }
  function strongCompanyMatch(master, sameName) {
    const named = ['Kundennummer', 'E-Mail', 'Adresse', 'Telefon'].map(reason => sameName.filter(company => matchingEvidence(master, company).includes(reason))).filter(group => group.length === 1).map(group => group[0]);
    const ids = [...new Set(named.map(company => String(company.id)))];
    return { company: ids.length === 1 ? sameName.find(company => String(company.id) === ids[0]) : null, conflict: ids.length > 1 };
  }
  function invoiceCount(company, invoices) {
    return (invoices || []).filter(invoice => String(invoice.customer_no || '') === String(company.customer_no || '') || String(invoice.company_id || invoice.customer?.id || '') === String(company.id)).length;
  }
  function rankedCompanies(companies, invoices) {
    return companies.slice().sort((a, b) => invoiceCount(b, invoices) - invoiceCount(a, invoices) || Number(b.id) - Number(a.id));
  }
  const emptyCache = () => ({ companies: [], invoices: [], paymentTerms: [], syncedAt: 0 });
  let remotePNumbers=[];
  const cached = async () => {const value=window.sehviaStorageService?await window.sehviaStorageService.get(CACHE_KEY,emptyCache()):read(CACHE_KEY,emptyCache());remotePNumbers=(value.companies||[]).map(item=>item.customer_no);return value};
  const writeCache = value => window.sehviaStorageService?window.sehviaStorageService.set(CACHE_KEY,value):Promise.resolve(write(CACHE_KEY,value));
  const statuses = () => read(STATUS_KEY, {});
  function updateStatus(id, value) { const all = statuses(); all[String(id)] = { ...(all[String(id)] || {}), ...value }; write(STATUS_KEY, all); window.sehviaPapierkramRefreshOrders?.(); }
  async function sync(force = false) {
    if (localStorage.getItem('sehviaAccountingModeV1') && localStorage.getItem('sehviaAccountingModeV1') !== 'papierkram') return { state:'disabled', companies:[], invoices:[], paymentTerms:[] };
    if (!config().token) return cached();
    const old = await cached();
    if (!force && Date.now() - old.syncedAt < 15 * 60 * 1000) return old;
    const [companies, invoices, paymentTerms] = await Promise.all([
      allPages('/contact/companies'), allPages('/income/invoices'), allPages('/income/payment_terms')
    ]);
    const fresh = { companies, invoices, paymentTerms, syncedAt: Date.now() };
    await writeCache(fresh);remotePNumbers=companies.map(item=>item.customer_no);
    const customerValues = companies.filter(item => item.contact_type === 'customer').map(item => item.customer_no);
    const invoiceValues = invoices.map(item => item.invoice_no);
    const currentCustomer = localStorage.getItem(CUSTOMER_SEQUENCE_KEY);
    const localNumbers = masters().map(item => String(item.customerNo || ''));
    const numericCustomerFormat = /^\d+$/.test(currentCustomer || '') || (!currentCustomer && localNumbers.concat(customerValues).some(value => /^\d+$/.test(String(value || ''))));
    if (!numericCustomerFormat && (!currentCustomer || /^K-\d+$/i.test(currentCustomer))) {
      const next = nextNumber(customerValues.concat(masters().map(item => item.customerNo)), 'K', 1);
      if (!currentCustomer || numberParts(next, 'K') > numberParts(currentCustomer, 'K')) localStorage.setItem(CUSTOMER_SEQUENCE_KEY, next);
    }
    const currentInvoice = localStorage.getItem(INVOICE_SEQUENCE_KEY);
    if (!currentInvoice || /^R-\d+$/i.test(currentInvoice)) {
      const next = nextNumber(invoiceValues.concat((typeof getOrders === 'function' ? getOrders() : []).map(localInvoiceNo)), 'R', 1);
      if (!currentInvoice || numberParts(next, 'R') > numberParts(currentInvoice, 'R')) localStorage.setItem(INVOICE_SEQUENCE_KEY, next);
    }
    fresh.report = await matchOpenOrders(companies, invoices);
    return fresh;
  }

  async function matchOpenOrders(companies, invoices = [], selected = {}) {
    const all = typeof getOrders === 'function' ? getOrders().slice() : [], known = masters();
    all.forEach(order => {
      const fields = orderFields(order), number = String(fields.customerNo || '');
      if (!number || known.some(item => String(item.id || item.customerNo) === String(fields.customerMasterId || number))) return;
      known.push({ id: fields.customerMasterId || number, customerNo: number, firstName: fields.firstName, lastName: fields.lastName });
    });
    let changedOrders = false, changedMasters = false;
    const report = { account: config().subdomain, linked: [], keptLocal: [], conflicts: [], ambiguous: [], ambiguousChoices: [], syncedAt: Date.now() };
    const valid = companies.filter(item => item.contact_type === 'customer' && item.id && item.customer_no);
    for (const master of known) {
      const name = normalizedName(customerName(master));
      if (!name) continue;
      const sameName = valid.filter(item => normalizedName(item.name) === name);
      const choiceId = selected[masterKey(master)], strong = !master.papierkram_company_id && !choiceId ? strongCompanyMatch(master, sameName) : null;
      const matches = master.papierkram_company_id
        ? valid.filter(item => String(item.id) === String(master.papierkram_company_id))
        : choiceId ? sameName.filter(item => String(item.id) === String(choiceId))
          : strong?.company ? [strong.company]
            : sameName.filter(item => identityCompatible(master, item) || (strong?.conflict && matchingEvidence(master, item).length));
      if (!master.papierkram_company_id && matches.length > 1) {
        const ranked = rankedCompanies(matches, invoices).sort((a, b) => Number(known.some(item => item !== master && String(item.papierkram_company_id || '') === String(a.id))) - Number(known.some(item => item !== master && String(item.papierkram_company_id || '') === String(b.id)))), nameText = customerName(master);
        report.ambiguous.push(nameText + ': mehrere passende Papierkram-Kunden (IDs: ' + matches.map(item => item.id).join(', ') + '). Bitte Zuordnung wählen.');
        report.ambiguousChoices.push({ customerKey: masterKey(master), name: nameText, customerNo: master.customerNo || '', recommendedId: ranked[0].id,
          candidates: ranked.map(item => ({ id: item.id, customerNo: item.customer_no, city: item.postal_city || item.city || '', street: item.postal_street || '', invoiceCount: invoiceCount(item, invoices) })) });
        continue;
      }
      if (!matches.length && sameName.length && !master.papierkram_company_id) {
        report.conflicts.push(customerName(master) + ': Name in Papierkram gefunden, aber E-Mail oder Postleitzahl weicht ab. Bitte Zuordnung prüfen.');
        continue;
      }
      if (!matches.length && companies.some(item => item.contact_type === 'customer' && normalizedName(item.name) === name && !item.customer_no)) {
        report.conflicts.push(customerName(master) + ': Papierkram-Kunde ohne Kundennummer gefunden. Bitte Zuordnung prüfen.');
        continue;
      }
      if (matches.length !== 1) continue;
      const remote = matches[0], oldNo = String(master.customerNo || ''), newNo = String(remote.customer_no), wasLinked = !!master.papierkram_company_id;
      const linkedOwner = known.find(item => item !== master && String(item.id || item.customerNo) !== String(master.id || oldNo) && String(item.papierkram_company_id || '') === String(remote.id));
      if (linkedOwner) {
        if (normalizedName(customerName(linkedOwner)) !== name) report.conflicts.push(customerName(master) + ': Papierkram-ID ' + remote.id + ' ist im Tablet bereits mit ' + (customerName(linkedOwner) || 'einem anderen Kunden') + ' verknüpft.');
        continue;
      }
      const owner = known.find(item => item !== master && String(item.id || item.customerNo) !== String(master.id || oldNo) && String(item.customerNo || '').toUpperCase() === newNo.toUpperCase());
      if (owner && oldNo === newNo) {
        report.conflicts.push(customerName(master) + ' hat in Papierkram ' + newNo + ', diese Nummer ist im Tablet aber bereits an ' + (customerName(owner) || 'einen anderen Kunden') + ' vergeben.');
        continue;
      }
      const related = all.filter(order => String(orderFields(order).customerMasterId || orderFields(order).customerNo) === String(master.id || oldNo));
      const hasPaidHistory = related.some(order => order.workflowStatus === 'Bezahlt');
      const keepLocal = !!choiceId || !!strong?.company || hasPaidHistory || !!owner || (wasLinked && oldNo !== newNo);
      if (!keepLocal && !wasLinked) {
        for (const order of related) {
          const index = all.indexOf(order);
          const copy = JSON.parse(JSON.stringify(order));
          if (oldNo && oldNo !== newNo) {
            const domain = typeof sehviaDomain === 'function' ? sehviaDomain() : null;
            all[index] = domain?.correctOrderCustomerNumber ? domain.correctOrderCustomerNumber(copy, oldNo, newNo, new Date().toISOString()) : copy;
          } else all[index] = copy;
          orderFields(all[index]).papierkram_company_id = remote.id;
          changedOrders = true;
        }
      }
      if (String(master.papierkram_company_id || '') !== String(remote.id) || master.papierkram_customer_no !== newNo) {
        master.papierkram_company_id = remote.id;
        master.papierkram_customer_no = newNo;
        if (!keepLocal && !wasLinked) {
          master.customerNo = newNo;
          if (master.id === oldNo) master.id = newNo;
        }
        changedMasters = true;
        if (!keepLocal) report.linked.push(customerName(master) + ': ' + oldNo + ' → ' + newNo + ' (Papierkram-ID ' + remote.id + ')');
      }
      if (keepLocal && oldNo !== newNo) report.keptLocal.push(customerName(master) + ': Tablet ' + oldNo + ', Papierkram ' + newNo + ' (ID ' + remote.id + ')' + (owner ? '; Tablet-Nummer ' + newNo + ' gehört zu ' + (customerName(owner) || 'einem anderen Kunden') : ''));
    }
    if (changedOrders) await saveOrders(all, { customerNumberCascade: true, throwOnError: true });
    if (changedMasters) await writeMasters(known);
    write(REPORT_KEY, report);
    if (changedOrders && typeof renderOrders === 'function') renderOrders();
    renderSyncBanner();
    return report;
  }

  const orderById = id => (typeof getOrders === 'function' ? getOrders() : []).find(order => String(order.id) === String(id));
  const remoteName = order => 'SehVia Auftrag ' + String(order.data?.fields?.orderNo || order.id) + ' [SehVia:' + String(order.id) + ']';
  const localInvoiceNo = order => String(order?.invoiceIdentity?.invoiceNo || orderFields(order).invoiceNo || orderFields(order).papierkramInvoiceNo || '').trim();
  async function persistOrder(id, patch) {
    const all = getOrders().slice(), index = all.findIndex(item => String(item.id) === String(id));
    if (index < 0) throw new Error('Der lokal gespeicherte Auftrag fehlt.');
    let next = JSON.parse(JSON.stringify(all[index]));
    const fields = orderFields(next), at = new Date().toISOString(), domain = typeof sehviaDomain === 'function' ? sehviaDomain() : null;
    if (patch.customerNo && fields.customerNo && patch.customerNo !== fields.customerNo && domain?.correctOrderCustomerNumber) next = domain.correctOrderCustomerNumber(next, fields.customerNo, patch.customerNo, at);
    if (patch.invoiceNo && localInvoiceNo(next) && patch.invoiceNo !== localInvoiceNo(next) && domain?.correctInvoiceNumber) next = domain.correctInvoiceNumber(next, patch.invoiceNo, all, at);
    if (patch.customerNo && !orderFields(next).customerNo) orderFields(next).customerNo = patch.customerNo;
    if (patch.invoiceNo && !localInvoiceNo(next)) orderFields(next).invoiceNo = patch.invoiceNo;
    if (patch.invoiceNo) orderFields(next).papierkramInvoiceNo = patch.invoiceNo;
    if (patch.companyId) orderFields(next).papierkram_company_id = patch.companyId;
    if (patch.invoiceId) orderFields(next).papierkram_invoice_id = patch.invoiceId;
    all[index] = next;
    await saveOrders(all, {
      customerNumberCascade: true, throwOnError: true,
      allowCustomerNumberCorrectionIds: [String(id)], allowInvoiceNumberCorrectionIds: [String(id)]
    });
    const stored = await dbGet('orders');
    const found = Array.isArray(stored) && stored.find(item => String(item.id) === String(id));
    if (!found || (patch.invoiceNo && localInvoiceNo(found) !== patch.invoiceNo)) throw new Error('Die offiziellen Nummern konnten lokal nicht bestätigt werden.');
    if (typeof renderOrders === 'function') renderOrders();
    return found;
  }
  async function persistMaster(order, company) {
    const list = masters(), fields = orderFields(order), oldNo = String(fields.customerNo || '');
    const index = list.findIndex(item => String(item.id || item.customerNo) === String(fields.customerMasterId || oldNo));
    if (index < 0) {
      list.push({ id: fields.customerMasterId || oldNo || company.customer_no, customerNo: oldNo,
        firstName: fields.firstName || '', lastName: fields.lastName || '', birth: fields.birth || '',
        street: fields.street || '', houseNo: fields.houseNo || '', postalCode: fields.postalCode || '',
        city: fields.city || '', phone: fields.phone || '', email: fields.email || '' });
    }
    const customer = list[index < 0 ? list.length - 1 : index], official = String(company.customer_no || '');
    const keepLocal = keepLocalCustomerNumber(order, company);
    customer.papierkram_company_id = company.id;
    customer.papierkram_customer_no = official;
    if (official) {
      if (!keepLocal) {
        customer.customerNo = official;
        if (customer.id === oldNo) customer.id = official;
      }
    }
    await writeMasters(list);
  }
  function paidHistoryFor(order) {
    const fields = orderFields(order), identity = String(fields.customerMasterId || fields.customerNo || '');
    return (typeof getOrders === 'function' ? getOrders() : []).some(item => item.workflowStatus === 'Bezahlt' && String(orderFields(item).customerMasterId || orderFields(item).customerNo || '') === identity);
  }
  function keepLocalCustomerNumber(order, company) {
    if (paidHistoryFor(order)) return true;
    const fields = orderFields(order), identity = String(fields.customerMasterId || fields.customerNo || '');
    const known = masters(), master = known.find(item => String(item.id || item.customerNo) === identity);
    const official = String(company.customer_no || '').toUpperCase();
    if (master?.papierkram_company_id && String(master.customerNo || '').toUpperCase() !== official) return true;
    return known.some(item => String(item.id || item.customerNo) !== identity && String(item.customerNo || '').toUpperCase() === official) ||
      (typeof getOrders === 'function' && getOrders().some(item => String(orderFields(item).customerMasterId || orderFields(item).customerNo || '') !== identity && String(orderFields(item).customerNo || '').toUpperCase() === official));
  }
  async function persistRelatedOrders(orderId, oldNo, company) {
    if (!oldNo || oldNo === String(company.customer_no)) return;
    const all = getOrders().slice(), domain = typeof sehviaDomain === 'function' ? sehviaDomain() : null;
    if (!domain?.correctOrderCustomerNumber) throw new Error('Kundenverknüpfungen können nicht aktualisiert werden.');
    let changed = false;
    all.forEach((item, index) => {
      const fields = orderFields(item);
      if (String(item.id) === String(orderId) || fields.customerNo !== oldNo || item.workflowStatus === 'Bezahlt') return;
      const next = domain.correctOrderCustomerNumber(JSON.parse(JSON.stringify(item)), oldNo, company.customer_no, new Date().toISOString());
      orderFields(next).papierkram_company_id = company.id;
      all[index] = next; changed = true;
    });
    if (changed) await saveOrders(all, { customerNumberCascade: true, throwOnError: true });
  }
  function matchedCompany(order, companies) {
    const fields = orderFields(order), id = Number(fields.papierkram_company_id) || Number(masters().find(item => String(item.id || item.customerNo) === String(fields.customerMasterId || fields.customerNo))?.papierkram_company_id);
    if (id) return companies.find(item => Number(item.id) === id) || null;
    const name = normalizedName(customerName(fields));
    if (!name) throw new Error('Für Papierkram fehlt der Kundenname.');
    const sameName = companies.filter(item => item.contact_type === 'customer' && normalizedName(item.name) === name);
    const strong = strongCompanyMatch(fields, sameName);
    if (strong.company) return strong.company;
    const matches = sameName.filter(item => identityCompatible(fields, item));
    if (strong.conflict) throw new Error('Mehrere widersprüchliche Papierkram-Treffer für denselben Namen. Bitte die Zuordnung im Papierkram-Hinweis wählen.');
    if (sameName.length && !matches.length) throw new Error('Name gefunden, aber Kontaktdaten weichen ab. Bitte Papierkram-Zuordnung prüfen.');
    if (matches.length > 1) throw new Error('Mehrere Papierkram-Kunden haben denselben Namen. Bitte die Zuordnung manuell prüfen.');
    return matches[0] || null;
  }
  async function ensureCompany(order, companies) {
    const fields = orderFields(order);
    let company = matchedCompany(order, companies);
    if (!company) {
      const linkedId = Number(fields.papierkram_company_id) || Number(masters().find(item => String(item.id || item.customerNo) === String(fields.customerMasterId || fields.customerNo))?.papierkram_company_id);
      if (linkedId) company = await request('GET', '/contact/companies/' + linkedId);
    }
    if (!company) {
      const fresh = await allPages('/contact/companies');
      company = matchedCompany(order, fresh);
      companies.splice(0, companies.length, ...fresh);
    }
    if (!company) {
      company = await request('POST', '/contact/companies', {
        name: customerName(fields), contact_type: 'customer', delivery_method: 'pdf',
        ...(fields.email ? { email: String(fields.email) } : {}),
        ...(fields.phone ? { phone: String(fields.phone) } : {}),
        ...(fields.street || fields.houseNo ? { postal_street: [fields.street, fields.houseNo].filter(Boolean).join(' ') } : {}),
        ...(fields.postalCode ? { postal_zip: String(fields.postalCode) } : {}),
        ...(fields.city ? { postal_city: String(fields.city) } : {})
      });
      if (!company?.id || !company?.customer_no) throw new Error('Papierkram hat den Kunden ohne ID oder Kundennummer angelegt; bitte im Account prüfen.');
      companies.push(company);
    }
    if (!company.customer_no) throw new Error('Der Papierkram-Kunde hat keine offizielle Kundennummer.');
    const keepLocal = keepLocalCustomerNumber(order, company);
    await persistOrder(order.id, { companyId: company.id, ...(keepLocal ? {} : { customerNo: company.customer_no }) });
    if (!keepLocal) await persistRelatedOrders(order.id, String(fields.customerNo || ''), company);
    await persistMaster(order, company);
    return company;
  }
  function invoicePayload(order, companyId, paymentTermId) {
    const fields = orderFields(order), core = window.SehViaInvoiceCockpitCore;
    if (!core?.buildInvoiceItems) throw new Error('Die Rechnungspositionslogik ist nicht geladen.');
    const source = core.buildInvoiceItems(fields), total = core.parseMoney(fields.totalPrice) || core.parseMoney(fields.clPrice) || 0;
    if (!(total > 0) || !source.length) throw new Error('Der Auftrag hat keine gültigen Rechnungspositionen.');
    const optical = fields.orderType === 'Brille' || !fields.orderType ? window.sehviaInvoiceOpticalDetails?.(fields) : null;
    const textLine = name => ({ name, start_new_item_group: true });
    const items = source.map(item => {
      const name = item.kind === 'frame' ? 'Fassung: ' + optical?.frame : item.kind === 'lenses' ? 'Gläser: ' + optical?.lens : String(item.description || 'Leistung');
      return { name: name.slice(0, 180), quantity: Number(item.quantity), unit: String(item.unit || 'Leistung'),
        price: Math.round(Number(item.unitPrice) / (1 + Number(item.vat ?? 19) / 100) * 10000) / 10000, vat_rate: Number(item.vat ?? 19) / 100 };
    });
    if (optical) {
      items.unshift(textLine('Brillenart: ' + optical.glassesType));
      const lastLens = items.findIndex(item => item.name.startsWith('Gläser: '));
      items.splice(lastLens < 0 ? items.length : lastLens + 1, 0, textLine('Sehwerte R: ' + optical.right), textLine('Sehwerte L: ' + optical.left));
    }
    if (items.some(item => !item.start_new_item_group && (!Number.isFinite(item.quantity) || !Number.isFinite(item.price) || !Number.isFinite(item.vat_rate)))) throw new Error('Ungültige Rechnungsposition.');
    return {
      name: optical?.glassesType || String(fields.invoiceSubject || fields.glassesType || fields.orderType || 'Leistung'),
      customer: { id: Number(companyId) }, payment_term: { id: Number(paymentTermId) },
      line_items: items, gross: false,
      document_date: /^\d{4}-\d{2}-\d{2}$/.test(fields.date || '') ? fields.date : new Date().toISOString().slice(0, 10),
      supply_date: /^\d{4}-\d{2}-\d{2}$/.test(fields.date || '') ? fields.date : new Date().toISOString().slice(0, 10)
    };
  }
  const paymentTerm = data => {
    const selected = Number(config().paymentTermId);
    if (selected && data.paymentTerms.some(item => Number(item.id) === selected)) return selected;
    const fallback = Number(data.paymentTerms.find(item => Number(item.id) > 0)?.id);
    if (!fallback) throw new Error('Papierkram liefert keine Zahlungsbedingung. Bitte die Einstellungen im Papierkram-Account prüfen.');
    return fallback;
  };
  async function finalize(id, options = {}) {
    if (localStorage.getItem('sehviaAccountingModeV1') && localStorage.getItem('sehviaAccountingModeV1') !== 'papierkram') return { state:'disabled' };
    const settings = config(), order = orderById(id);
    if (!order || order.status !== 'completed') throw new Error('Der Auftrag ist lokal nicht abgeschlossen.');
    if (!settings.token) return options.force ? { state:'pending', message:'Papierkram-API-Token fehlt. Bitte unter Einstellungen hinterlegen.' } : { state:'disabled' };
    if (!settings.autoTransfer && !options.force) return { state: 'disabled' };
    updateStatus(id, { state: 'pending', message: '' });
    try {
      const data = await sync(false), companies = data.companies.slice();
      const customer = await ensureCompany(orderById(id), companies);
      const latest = orderById(id), marker = remoteName(latest), prior = statuses()[String(id)];
      const linkedId = Number(orderFields(latest).papierkram_invoice_id) || (prior?.account === settings.subdomain ? Number(prior?.invoiceId) : 0);
      let invoice = null;
      if (linkedId) {
        try { invoice = await request('GET', '/income/invoices/' + linkedId); }
        catch (error) {
          if (Number(options.missingDraftId) !== linkedId || !/^Papierkram HTTP 404\b/.test(String(error?.message || error))) throw error;
        }
      }
      if (!invoice) {
        const known = data.invoices.filter(item => item.name === marker || (localInvoiceNo(latest) && item.invoice_no === localInvoiceNo(latest) && item.customer_no === customer.customer_no));
        if (known.length > 1) throw new Error('Mehrere passende Rechnungen in Papierkram gefunden; bitte manuell prüfen.');
        invoice = known[0] || null;
      }
      if (!invoice) {
        const fresh = await allPages('/income/invoices');
        const same = fresh.filter(item => item.name === marker);
        if (same.length > 1) throw new Error('Mehrere Rechnungen mit derselben SehVia-Kennung gefunden.');
        invoice = same[0] || null;
      }
      if (!invoice) {
        invoice = await request('POST', '/income/invoices', invoicePayload(latest, customer.id, paymentTerm(data)));
        if (!invoice?.id) throw new Error('Papierkram hat keine Rechnungs-ID zurückgegeben; vor erneutem Versuch im Account prüfen.');
      }
      updateStatus(id, { state: 'draft', account: settings.subdomain, invoiceId: invoice.id, companyId: customer.id, message: '' });
      await persistOrder(id, { companyId: customer.id, ...(keepLocalCustomerNumber(latest, customer) ? {} : { customerNo: customer.customer_no }), invoiceId: invoice.id });
      if (invoice.customer_no && invoice.customer_no !== customer.customer_no) throw new Error('Rechnung und Kunde stimmen in Papierkram nicht überein.');
      if (invoice.state && invoice.state !== 'draft') {
        if (invoice.invoice_no) await persistOrder(id, { invoiceNo: invoice.invoice_no });
        updateStatus(id, { state: 'synced', invoiceNo: invoice.invoice_no || '', message: '', syncedAt: Date.now() });
        return { state: 'synced', invoiceId: invoice.id, invoiceNo: invoice.invoice_no || '' };
      }
      const expected = window.SehViaInvoiceCockpitCore.parseMoney(orderFields(latest).totalPrice) || 0;
      const difference = Number.isFinite(Number(invoice.total_gross)) && Math.abs(Number(invoice.total_gross) - expected) > 0.01;
      updateStatus(id, { state: 'draft', account: settings.subdomain, invoiceId: invoice.id, companyId: customer.id, message: difference ? 'Entwurf übertragen; Betrag in Papierkram prüfen.' : '', syncedAt: Date.now() });
      const oldCache = await cached(); oldCache.invoices = [invoice, ...oldCache.invoices.filter(item => Number(item.id) !== Number(invoice.id))]; await writeCache(oldCache);
      return { state: 'draft', invoiceId: invoice.id, message: difference ? 'Betrag im Papierkram-Entwurf prüfen.' : '' };
    } catch (error) {
      updateStatus(id, { state: statuses()[String(id)]?.invoiceId ? 'draft' : 'pending', message: String(error?.message || error) });
      return { state: 'pending', message: String(error?.message || error) };
    }
  }
  const canSendDraft = order => !!order && order.status === 'completed' && !Number(orderFields(order).papierkram_invoice_id) && !Number(statuses()[String(order.id)]?.invoiceId);
  function showDraftResult(result) {
    const panel = document.querySelector('#orders');
    if (!panel?.prepend) return result;
    let notice = panel.querySelector('#papierkramTransferStatus');
    if (!notice) { notice = document.createElement('div'); notice.id = 'papierkramTransferStatus'; panel.prepend(notice); }
    const ok = result.state === 'draft' || result.state === 'synced';
    notice.className = ok ? 'notice' : 'notice warn';
    notice.setAttribute('role', ok ? 'status' : 'alert');
    notice.textContent = result.state === 'sending' ? 'Papierkram-Übertragung läuft …' : ok
      ? (result.state === 'draft' ? 'Papierkram-Entwurf ' + result.invoiceId : 'Papierkram-Rechnung ' + (result.invoiceNo || result.invoiceId)) + ' übertragen.' + (result.message ? ' ' + result.message : '')
      : 'Papierkram-Übertragung fehlgeschlagen: ' + (result.message || 'Bitte Verbindung und Einstellungen prüfen.');
    return result;
  }
  async function sendDraft(id) {
    showDraftResult({ state:'sending' });
    try { return showDraftResult(await finalize(id, { force:true })); }
    catch (error) { return showDraftResult({ state:'pending', message:String(error?.message || error) }); }
  }

  const resendingDrafts = new Set();
  function canResendDeletedDraft(order) {
    if (!order) return false;
    const fields = orderFields(order), prior = statuses()[String(order.id)], invoiceId = Number(fields.papierkram_invoice_id);
    return order.status === 'completed' && !!config().token && !!invoiceId && !fields.papierkramInvoiceNo && !prior?.invoiceNo && prior?.state !== 'synced' && (!prior?.invoiceId || Number(prior.invoiceId) === invoiceId) && (!prior?.account || prior.account === config().subdomain);
  }
  async function resendDeletedDraft(id) {
    if (localStorage.getItem('sehviaAccountingModeV1') && localStorage.getItem('sehviaAccountingModeV1') !== 'papierkram') return { state:'disabled' };
    const key = String(id), order = orderById(id), fields = orderFields(order), prior = statuses()[key], oldId = Number(fields.papierkram_invoice_id);
    if (!order || order.status !== 'completed' || !config().token || !oldId || fields.papierkramInvoiceNo || prior?.invoiceNo || prior?.state === 'synced' || (prior?.invoiceId && Number(prior.invoiceId) !== oldId) || (prior?.account && prior.account !== config().subdomain)) throw new Error('Dieser Auftrag hat keinen erneut übertragbaren Papierkram-Entwurf.');
    if (resendingDrafts.has(key)) return { state: 'pending', message: 'Die erneute Übertragung läuft bereits.' };
    if (!confirm('Papierkram-Entwurf ' + oldId + ' für Auftrag ' + (fields.orderNo || id) + ' erneut prüfen? Nur wenn er in Papierkram gelöscht wurde, wird ein neuer Entwurf angelegt.')) return { state: 'cancelled' };
    resendingDrafts.add(key);
    try {
      try {
        await request('GET', '/income/invoices/' + oldId);
        return { state: 'exists', message: 'Der Papierkram-Entwurf ist noch vorhanden. Es wurde keine Dublette angelegt.' };
      } catch (error) {
        if (!/^Papierkram HTTP 404\b/.test(String(error?.message || error))) throw error;
      }
      await sync(true);
      return await finalize(id, { missingDraftId: oldId, force: true });
    } finally { resendingDrafts.delete(key); }
  }

  window.sehviaPapierkramRenderOverview = (overlay, order) => {
    const actions = overlay?.querySelector('.actions'), fields = orderFields(order), prior = statuses()[String(order.id)];
    if (!actions) return;
    let button = actions.querySelector('[data-papierkram-resend]');
    const eligible = order.status === 'completed' && !!config().token && !!Number(fields.papierkram_invoice_id) && !fields.papierkramInvoiceNo && !prior?.invoiceNo && prior?.state !== 'synced' && (!prior?.invoiceId || Number(prior.invoiceId) === Number(fields.papierkram_invoice_id)) && (!prior?.account || prior.account === config().subdomain);
    if (!eligible) { button?.remove(); return; }
    if (!button) {
      button = document.createElement('button'); button.type = 'button'; button.className = 'btn secondary'; button.dataset.papierkramResend = '1';
      button.textContent = 'Erneut an Papierkram senden (Entwurf)';
      actions.insertBefore(button, overlay.querySelector('#orderOverviewInvoice'));
    }
    button.onclick = async () => {
      button.disabled = true;
      try {
        const result = await resendDeletedDraft(overlay.dataset.orderId);
        if (result.state !== 'cancelled') alert(result.state === 'draft' ? 'Neuer Papierkram-Entwurf angelegt und mit dem Auftrag verknüpft.' : result.message || 'Die erneute Übertragung konnte nicht abgeschlossen werden.');
      } catch (error) { alert('Papierkram-Entwurf konnte nicht erneut übertragen werden: ' + String(error?.message || error)); }
      finally { button.disabled = false; }
    };
  };

  const P_SEQUENCE_KEY = 'sehviaPapierkramPSequenceV1';
  function nextPNumber() {
    const configured = numberParts(localStorage.getItem(P_SEQUENCE_KEY), 'P') || 239;
    const local = masters().map(item => item.customerNo).concat((typeof getOrders === 'function' ? getOrders() : []).map(item => orderFields(item).customerNo));
    const remote = remotePNumbers;
    return nextNumber(local.concat(remote), 'P', configured);
  }
  function addPChoice(input) {
    if (!input || input.closest('.field')?.querySelector('[data-papierkram-p-choice]')) return;
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'btn secondary'; button.dataset.papierkramPChoice = '1';
    button.style.marginTop = '6px'; button.textContent = 'Nächste P-Nummer vergeben (' + nextPNumber() + ')';
    button.onclick = () => {
      input.value = nextPNumber(); input.dispatchEvent(new Event('input', { bubbles: true })); input.focus();
    };
    input.closest('.field')?.append(button);
  }
  function visibleConflicts(report) {
    return (report?.conflicts || []).filter(entry => {
      const linked = String(entry).match(/^(.*?): Papierkram-ID \d+ ist im Tablet bereits mit (.*?) verknüpft\.?$/);
      return !linked || normalizedName(linked[1]) !== normalizedName(linked[2]);
    });
  }
  function groupedMessages(entries) {
    const groups = new Map();
    entries.forEach(entry => { const name = String(entry).split(':')[0], key = normalizedName(name); if (!groups.has(key)) groups.set(key, []); if (!groups.get(key).includes(entry)) groups.get(key).push(entry); });
    return [...groups.values()].map(messages => messages.join(' · '));
  }
  async function applyCompanyChoices(pairs) {
    const report = read(REPORT_KEY, null), data = await cached();
    if (!report || report.account !== config().subdomain || !Array.isArray(data.companies)) throw new Error('Bitte zuerst einen aktuellen Papierkram-Abgleich starten.');
    const selected = {}, assigned = new Set();
    for (const pair of pairs) {
      const choice = (report.ambiguousChoices || []).find(item => item.customerKey === pair.customerKey), id = String(pair.companyId);
      if (!choice || !choice.candidates.some(item => String(item.id) === id) || !data.companies.some(item => String(item.id) === id)) throw new Error('Die gewählte Papierkram-Zuordnung ist nicht mehr verfügbar. Bitte erneut abgleichen.');
      if (assigned.has(id) || masters().some(item => masterKey(item) !== pair.customerKey && String(item.papierkram_company_id || '') === id)) throw new Error('Papierkram-ID ' + id + ' ist bereits einer anderen Tablet-Kundenakte zugeordnet.');
      assigned.add(id);selected[pair.customerKey] = id;
    }
    return matchOpenOrders(data.companies, data.invoices || [], selected);
  }
  async function applyRecommendedChoices() {
    const report = read(REPORT_KEY, null), choices = report?.ambiguousChoices || [], used = new Set(masters().map(item => String(item.papierkram_company_id || '')).filter(Boolean)), pairs = [];
    for (const choice of choices) {
      const candidate = choice.candidates.find(item => !used.has(String(item.id)));
      if (!candidate) continue;
      used.add(String(candidate.id));pairs.push({ customerKey: choice.customerKey, companyId: candidate.id });
    }
    if (!pairs.length) throw new Error('Für die gelisteten Kunden ist keine freie empfohlene Papierkram-ID verfügbar.');
    const result = await applyCompanyChoices(pairs);
    if (pairs.length < choices.length) alert('Für ' + (choices.length - pairs.length) + ' weitere Tablet-Kundenakten ist keine freie Papierkram-ID verfügbar. Diese Fälle bleiben zur Prüfung sichtbar.');
    return result;
  }
  function renderSyncReport(target, report, onlyIssues = false) {
    const reconciliation=document.querySelector('#sehviaCustomerReconciliation');
    if(reconciliation&&target.contains(reconciliation))document.querySelector('#papierkramLiveSettings')?.append(reconciliation);
    target.textContent = '';
    if (!report || report.account !== config().subdomain) return;
    const title = document.createElement('strong');
    title.textContent = 'Papierkram-Abgleich (Stand ' + new Date(report.syncedAt).toLocaleString('de-DE') + ')';
    target.append(title);
    const actions=document.createElement('div');actions.className='actions';actions.style.cssText='display:flex;flex-wrap:wrap;gap:8px;margin:10px 0';target.append(actions);
    const choices = report.ambiguousChoices || [];
    if (choices.length) {
      const bulk = document.createElement('button');bulk.type = 'button';bulk.className = 'btn primary';bulk.textContent = 'Alle empfohlenen Zuordnungen automatisch übernehmen';bulk.style.margin = '10px 0';
      bulk.onclick = async () => { bulk.disabled = true;try { const next = await applyRecommendedChoices();renderSyncReport(target, next, onlyIssues); } catch (error) { alert('Papierkram-Zuordnung fehlgeschlagen: ' + String(error?.message || error)); } finally { bulk.disabled = false; } };
      actions.append(bulk);
    }
    if(window.sehviaStorageService?.verifyReconciliationLicense)void window.sehviaStorageService.verifyReconciliationLicense().then(()=>{
      if(!target.isConnected||target.firstChild!==title||!actions.isConnected)return;
      const reconcile=document.createElement('button');reconcile.type='button';reconcile.className='btn primary';reconcile.textContent='Papierkram-Nummern & P00100-Bereinigung (Vorschau & Start)';
      reconcile.dataset.sehviaReconciliationOpen='1';
      reconcile.onclick=event=>{event.preventDefault();event.stopPropagation();if(typeof window.sehviaOpenCustomerReconciliation==='function')window.sehviaOpenCustomerReconciliation();else alert('Die Nummern-Bereinigung ist noch nicht bereit. Bitte die Einstellungen erneut öffnen.')};
      actions.append(reconcile);
    }).catch(()=>{});
    for (const [label, entries] of [
      ['Neu verknüpft / aktualisiert', report.linked || []],
      ['Verknüpft (lokale Tablet-Nummer beibehalten)', report.keptLocal || []],
      ['Weitere Zuordnungen prüfen', visibleConflicts(report)],
      ['Ungelöste Konflikte (mehrdeutige Namens-Treffer)', report.ambiguous || []]
    ]) {
      if (onlyIssues && (label === 'Neu verknüpft / aktualisiert' || label === 'Verknüpft (lokale Tablet-Nummer beibehalten)')) continue;
      const ambiguous = label.startsWith('Ungelöste Konflikte'), groups = new Map();
      if (ambiguous) choices.forEach(choice => { const key = normalizedName(choice.name);if (!groups.has(key)) groups.set(key, []);groups.get(key).push(choice); });
      const shown = ambiguous && groups.size ? [...groups.values()] : groupedMessages(entries);
      const heading = document.createElement('p');
      heading.textContent = label + ': ' + shown.length;
      target.append(heading);
      if (!shown.length) continue;
      const list = document.createElement('ul');
      shown.forEach(entry => {
        const item = document.createElement('li');
        if (!ambiguous || !Array.isArray(entry)) item.textContent = entry;
        else {
          item.append(document.createTextNode(entry[0].name + (entry.length > 1 ? ' (' + entry.length + ' Tablet-Akten)' : '')));
          entry.forEach(choice => {
            const row = document.createElement('div'), select = document.createElement('select'), button = document.createElement('button');row.style.margin = '6px 0';
            const labelNode = document.createElement('span');labelNode.textContent = 'Tablet ' + (choice.customerNo || choice.customerKey) + ': ';row.append(labelNode);
            choice.candidates.forEach(candidate => { const option = document.createElement('option');option.value = String(candidate.id);option.textContent = 'ID ' + candidate.id + ' · ' + (candidate.customerNo || 'ohne Nummer') + (candidate.city ? ' · ' + candidate.city : '') + (candidate.invoiceCount ? ' · ' + candidate.invoiceCount + ' Rechnung(en)' : '');select.append(option); });
            select.value = String(choice.recommendedId);button.type = 'button';button.className = 'btn secondary';button.textContent = 'Übernehmen';
            button.onclick = async () => { button.disabled = true;try { const next = await applyCompanyChoices([{ customerKey: choice.customerKey, companyId: select.value }]);renderSyncReport(target, next, onlyIssues); } catch (error) { alert('Papierkram-Zuordnung fehlgeschlagen: ' + String(error?.message || error)); } finally { button.disabled = false; } };
            row.append(select, button);item.append(row);
          });
        }
        list.append(item);
      });
      target.append(list);
    }
  }
  function renderSyncBanner() {
    const table = document.querySelector('#ordersBody')?.closest('div');
    if (!table) return;
    let banner = document.querySelector('#papierkramSyncNotice');
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'papierkramSyncNotice'; banner.className = 'notice warn';
      table.before(banner);
    }
    const report = read(REPORT_KEY, null);
    banner.hidden = !config().token || report?.account !== config().subdomain || !(visibleConflicts(report).length || report.ambiguous?.length);
    if (!banner.hidden) renderSyncReport(banner, report, true);
  }
  function augmentNumberSettings() {
    const overlay = document.querySelector('#invoiceNumberSettingsOverlay');
    const home = document.querySelector('#sehviaPaperPanel') || document.querySelector('#uxSettingsBusiness');
    if (document.querySelector('#papierkramLiveSettings')) return;
    const anchor = overlay?.querySelector('#customerNumberPreview');
    if (!home && !anchor) return;
    const section = document.createElement('section');
    section.id = 'papierkramLiveSettings'; section.className = 'resultbox';
    section.innerHTML = '<div class="field"><label for="papierkramPNext">Nächste P-Nummer</label><input id="papierkramPNext" inputmode="text" placeholder="P-00239"></div><h3>Papierkram Live-Anbindung</h3><div class="field"><label for="papierkramSubdomain">Subdomain</label><input id="papierkramSubdomain" autocomplete="off" placeholder="meinbetrieb"></div><div class="field"><label for="papierkramToken">API-Token</label><input id="papierkramToken" type="password" autocomplete="off"></div><div class="field"><label for="papierkramPaymentTerm">Zahlungsbedingung für Entwürfe</label><select id="papierkramPaymentTerm"><option value="">Bitte nach Verbindungstest auswählen</option></select></div><label class="check"><input id="papierkramAutoTransfer" type="checkbox"><span>Aufträge beim Abschließen automatisch an Papierkram übertragen</span></label><div class="actions"><button type="button" class="btn secondary" id="papierkramSaveConfig">Zugang speichern</button><button type="button" class="btn secondary" id="papierkramSyncNow">Verbindung testen & Live-Abgleich starten</button></div><p class="small" id="papierkramLiveResult" role="status"></p>';
    if (home) home.append(section); else anchor.after(section);
    window.dispatchEvent(new Event('sehvia-papierkram-settings-ready'));
    const settings = config();
    section.querySelector('#papierkramPNext').value = localStorage.getItem(P_SEQUENCE_KEY) || nextPNumber();
    section.querySelector('#papierkramSubdomain').value = settings.subdomain || '';
    section.querySelector('#papierkramToken').value = settings.token || '';
    section.querySelector('#papierkramAutoTransfer').checked = !!settings.autoTransfer;
    const termSelect = section.querySelector('#papierkramPaymentTerm');
    const showPaymentTerms = terms => {
      const selected = String(config().paymentTermId || '');
      termSelect.replaceChildren(new Option('Bitte Zahlungsbedingung auswählen', ''));
      (Array.isArray(terms) ? terms : []).forEach(item => {
        const label = String(item.name || item.title || item.description || item.template_text || ('Zahlungsbedingung ' + item.id)).trim();
        termSelect.add(new Option(label + ' (ID ' + item.id + ')', String(item.id)));
      });
      termSelect.value = selected;
    };
    void cached().then(data=>showPaymentTerms(data.paymentTerms)).catch(error=>console.warn('Papierkram-Cache konnte nicht gelesen werden:',error));
    const reportBox = document.createElement('div');
    reportBox.className = 'resultbox';
    section.append(reportBox);
    const priorReport = read(REPORT_KEY, null);
    if (priorReport?.account === settings.subdomain) renderSyncReport(reportBox, priorReport);
    else reportBox.hidden = true;
    const message = value => { section.querySelector('#papierkramLiveResult').textContent = value; };
    section.querySelector('#papierkramSaveConfig').onclick = async () => {
      const pValue = document.querySelector('#papierkramPNext').value.trim();
      const subdomain = section.querySelector('#papierkramSubdomain').value.trim().toLowerCase();
      const token = section.querySelector('#papierkramToken').value.trim();
      if (!numberParts(pValue, 'P')) {message('Bitte eine gültige P-Nummer wie P-00239 eingeben.');return false}
      if ((subdomain || token) && (!validSubdomain(subdomain) || !token)) {message('Bitte gültige Subdomain und API-Token vollständig eingeben.');return false}
      const previous = config();
      if (previous.subdomain !== subdomain || previous.token !== token) {
        try{if(window.sehviaStorageService)await window.sehviaStorageService.remove(CACHE_KEY);else localStorage.removeItem(CACHE_KEY);remotePNumbers=[]}catch(error){message('Cache konnte nicht sicher gelöscht werden: '+String(error?.message||error));return false}
        localStorage.removeItem(REPORT_KEY);
        reportBox.hidden = true;
        renderSyncBanner();
      }
      localStorage.setItem(P_SEQUENCE_KEY, pValue);
      write(CONFIG_KEY, { subdomain, token, autoTransfer: !!token && section.querySelector('#papierkramAutoTransfer').checked, paymentTermId: Number(termSelect.value) || null });
      message('Papierkram-Einstellungen lokal gespeichert. Nächste P-Nummer: ' + nextPNumber());return true;
    };
    section.querySelector('#papierkramToken').addEventListener('input', () => {
      const enabled = !!section.querySelector('#papierkramToken').value.trim();
      if (enabled && !config().token) section.querySelector('#papierkramAutoTransfer').checked = true;
    });
    section.querySelector('#papierkramSyncNow').onclick = async () => {
      if(!await section.querySelector('#papierkramSaveConfig').onclick())return;
      if (!config().token) return;
      const button = section.querySelector('#papierkramSyncNow'); button.disabled = true;
      try {
        const result = await sync(true);
        showPaymentTerms(result.paymentTerms);
        message('Verbunden: ' + result.companies.length + ' Kontakte und ' + result.invoices.length + ' Rechnungen abgeglichen. Bitte Zahlungsbedingung auswählen und Zugang speichern.');
        reportBox.hidden = false;
        renderSyncReport(reportBox, result.report);
      } catch (error) { message('Live-Abgleich fehlgeschlagen: ' + String(error?.message || error)); }
      finally { button.disabled = false; }
    };
  }
  function renderPendingOrders() {
    const state = statuses();
    document.querySelectorAll('#ordersBody tr').forEach(row => {
      const button = row.querySelector('[data-open]');
      const id = button?.dataset.open;
      if (!id || !['pending', 'draft', 'synced'].includes(state[id]?.state)) return;
      const badge = document.createElement('small');
      badge.className = 'storage-pill'; badge.style.display = 'block';
      badge.textContent = state[id].state === 'synced' ? 'An Papierkram übertragen' : state[id].invoiceId ? 'An Papierkram übertragen (Entwurf)' : 'Noch nicht an Papierkram übertragen';
      badge.title = state[id].message || '';
      row.cells[0]?.append(badge);
      if (state[id].message) { const detail = document.createElement('small'); detail.className = 'notice warn'; detail.style.display = 'block'; detail.textContent = state[id].message; row.cells[0]?.append(detail); }
      if (state[id].state !== 'pending') return;
      const retry = document.createElement('button');
      retry.type = 'button'; retry.className = 'btn secondary'; retry.dataset.papierkramRetry = id;
      retry.textContent = 'Jetzt nachholen / Sync';
      retry.onclick = async () => {
        retry.disabled = true;
        try {
          const result = await finalize(id);
          if (result.state === 'pending') alert('Papierkram-Übertragung noch offen: ' + result.message);
          if (typeof renderOrders === 'function') renderOrders();
        } catch (error) { alert('Papierkram-Übertragung fehlgeschlagen: ' + String(error?.message || error)); }
        finally { retry.disabled = false; }
      };
      row.cells[row.cells.length - 1]?.append(' ', retry);
    });
  }
  if (typeof renderOrders === 'function') {
    const originalRenderOrders = renderOrders;
    renderOrders = function () { originalRenderOrders(); renderPendingOrders(); renderSyncBanner(); };
    window.sehviaPapierkramRefreshOrders = () => renderOrders();
  }
  renderSyncBanner();
  const updateObservedUi = () => {
    augmentNumberSettings();
    addPChoice(document.querySelector('#customerNo'));
    addPChoice(document.querySelector('#master_customerNo'));
    const overview = document.querySelector('#orderOverviewOverlay');
    if (overview && !overview.hidden && overview.dataset.orderId) {
      const order = orderById(overview.dataset.orderId);
      if (order) window.sehviaPapierkramRenderOverview(overview, order);
    }
    document.querySelectorAll('[data-customer-number-conflict]:not([hidden])').forEach(notice => {
      if (notice.querySelector('[data-papierkram-conflict-p]')) return;
      const input = notice.closest('.field')?.querySelector('input');
      if (!input) return;
      const action = document.createElement('button'); action.type = 'button'; action.className = 'btn secondary';
      action.dataset.papierkramConflictP = '1'; action.textContent = 'Stattdessen als ' + nextPNumber() + ' vergeben';
      action.onclick = () => { input.value = nextPNumber(); input.dispatchEvent(new Event('input', { bubbles: true })); };
      notice.querySelector('.actions')?.append(action);
    });
  };
  let observedUiTimer = 0;
  const observedUiRoots = new WeakSet();
  const scheduleObservedUi = () => { clearTimeout(observedUiTimer); observedUiTimer = setTimeout(() => { observedUiTimer = 0; requestAnimationFrame(updateObservedUi); }, 250); };
  const uiRootObserver = new (window.SehViaUiObserver||MutationObserver)(scheduleObservedUi);
  const observeUiRoots = () => {
    ['#settings', '#customer', '#customerMasterOverlay', '#orderOverviewOverlay', '#houseVisitOverlay'].forEach(selector => {
      const root = document.querySelector(selector);
      if (!root || observedUiRoots.has(root)) return;
      observedUiRoots.add(root);
      uiRootObserver.observe(root, { childList: true, subtree: true });
      scheduleObservedUi();
    });
  };
  new (window.SehViaUiObserver||MutationObserver)(records => {
    if (records.some(record => [...record.addedNodes].some(node => node.nodeType === 1 && /^(customerMasterOverlay|orderOverviewOverlay|houseVisitOverlay)$/.test(node.id)))) observeUiRoots();
  },'#customerMasterOverlay,#orderOverviewOverlay,#houseVisitOverlay').observe(document.body, { childList: true });
  observeUiRoots();
  addPChoice(document.querySelector('#customerNo'));
  window.addEventListener('sehvia-storage-ready', () => { if (localStorage.getItem('sehviaDemoModeV1')!=='1' && config().token && (!localStorage.getItem('sehviaAccountingModeV1') || localStorage.getItem('sehviaAccountingModeV1')==='papierkram')) void sync(true).catch(error => console.warn('Papierkram-Live-Abgleich:', error?.message || error)); }, { once: true });
  if (window.sehviaStorageReady && localStorage.getItem('sehviaDemoModeV1')!=='1' && config().token && (!localStorage.getItem('sehviaAccountingModeV1') || localStorage.getItem('sehviaAccountingModeV1')==='papierkram')) void sync(true).catch(error => console.warn('Papierkram-Live-Abgleich:', error?.message || error));
  document.addEventListener('click', event => {
    if (!event.target.closest?.('#newCustomer,[data-open]')) return;
    if (config().token && (!localStorage.getItem('sehviaAccountingModeV1') || localStorage.getItem('sehviaAccountingModeV1')==='papierkram')) void sync(false).catch(error => console.warn('Papierkram-Live-Abgleich:', error?.message || error));
  }, true);

  window.sehviaPapierkramLive = { config, sync, finalize, sendDraft, canSendDraft, resendDeletedDraft, canResendDeletedDraft, nextPNumber, request, invoicePayload, keys: { CONFIG_KEY, CACHE_KEY, STATUS_KEY, P_SEQUENCE_KEY } };
  window.sehviaPapierkramFinalize = finalize;
})();
