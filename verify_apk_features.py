import json
import hashlib
import sys
import zipfile


apk_path = sys.argv[1]

with zipfile.ZipFile(apk_path) as apk:
    archive_names = apk.namelist()
    dex = apk.read("classes.dex")
    javascript = apk.read("assets/www/sehvia-app.js").decode("utf-8")
    domain = apk.read("assets/www/sehvia-domain.js").decode("utf-8")
    recovery = apk.read("assets/www/sehvia-recovery.js").decode("utf-8")
    core_bytes = apk.read("assets/www/sehvia-core.js")
    adapter_bytes = apk.read("assets/www/sehvia-core-adapter.js")
    integration_bytes = apk.read("assets/www/sehvia-core-integration.js")
    invoice_cockpit_bytes = apk.read("assets/www/sehvia-invoice-cockpit-core.js")
    statistics_core_bytes = apk.read("assets/www/sehvia-statistics-core.js")
    statistics_cockpit_bytes = apk.read("assets/www/sehvia-statistics-cockpit.js")
    core = core_bytes.decode("utf-8")
    adapter = adapter_bytes.decode("utf-8")
    integration = integration_bytes.decode("utf-8")
    invoice_cockpit = invoice_cockpit_bytes.decode("utf-8")
    statistics_core = statistics_core_bytes.decode("utf-8")
    statistics_cockpit = statistics_cockpit_bytes.decode("utf-8")
    html = apk.read("assets/www/index.html").decode("utf-8")
    service_worker = apk.read("assets/www/service-worker.js").decode("utf-8")
    import_script = apk.read("assets/www/papierkram-import-data.js").decode("utf-8").strip()
    import_prefix = "window.SEHVIA_PAPIERKRAM_IMPORT="
    import_payload = json.loads(import_script[len(import_prefix) : -1])
    import_audit = import_payload["audit"]
    checks = {
        "no_duplicate_archive_entries": len(archive_names) == len(set(archive_names)),
        "resources_arsc_stored": apk.getinfo("resources.arsc").compress_type
        == zipfile.ZIP_STORED,
        "keyboard_birth_installed": "installKeyboardBirthInputs();" in javascript,
        "birth_input_ids": all(
            field in javascript
            for field in ("master_birth", "clBirth", "houseVisitBirth")
        ),
        "main_birth_text": 'id="birth" type="text"' in html,
        "universal_drafts": "installUniversalDraftPersistence();" in javascript,
        "duplicate_protection": "installCustomerDuplicateProtection();" in javascript,
        "customer_lifecycle_retained_without_startup_mutation": "function installCustomerMasterLifecycle()" in javascript
        and "ensureCompletedCustomerNumbers" in javascript
        and "dataset.sehviaCustomerLifecycleStartup='disabled-statistics-cockpit-31066'" in javascript
        and "installCustomerMasterLifecycle();" not in javascript,
        "drafts_not_customers": "order.status==='draft'&&!text(f.customerNo).trim()"
        in javascript,
        "automatic_customer_number": "nextCustomerNo" in javascript,
        "customer_deletion": "data-master-delete" in javascript
        and "deleteCustomerMaster" in javascript,
        "cloud_customer_deletion": "deletedCustomers" in javascript
        and "oneDriveDeletedCustomers" in javascript,
        "measurement_suggestion_disabled": "customerMeasurementOrder" in javascript
        and "installMeasurementSuggestion" not in javascript
        and "previousMeasurementSnapshot" not in javascript
        and "legacyMeasurements" not in javascript
        and "dataset.sehviaMeasurementSuggestion='disabled-statistics-cockpit-31066'" in javascript,
        "shared_workflow": "Produkt und Preis" in javascript
        and "Zusatztests" in javascript,
        "non_prescription_glasses": 'id="nonPrescriptionGlasses"' in html
        and "Sonnenbrille ohne Stärke" in html,
        "papierkram_migration": "installPapierkramMigration" in javascript
        and "sehviaPapierkramMigrationReport" in javascript,
        "historical_invoices_preserved": "if(saved)return saved;" in javascript
        and "historical&&saved.items?.length" in javascript
        and all(
            order["data"]["fields"].get("invoiceJson")
            and order["data"]["fields"].get("papierkramPositionsJson")
            and order["data"]["fields"].get("papierkramInvoiceNo")
            for order in import_payload["orders"]
        ),
        "papierkram_contacts_complete": len(import_payload["contacts"]) == 199,
        "papierkram_orders_complete": len(import_payload["orders"]) == 323,
        "papierkram_pdfs_complete": import_audit["sourceInvoicePdfs"] == 307,
        "papierkram_items_complete": import_audit["sourceInvoiceItems"] == 636,
        "papierkram_split_invoices": import_audit["splitInvoices"] == 15,
        "papierkram_non_prescription": import_audit["nonPrescriptionSunglasses"] == 49,
        "papierkram_gross_reconciled": import_audit["grossReconciled"] is True
        and import_audit["sourceGrossSum"] == import_audit["allocatedOrderGrossSum"]
        == "67908.96",
        "papierkram_no_anomalies": import_audit["anomalyCount"] == 0,
        "papierkram_invoice_status_separate": all(
            order["workflowStatus"]
            == (
                "Bezahlt"
                if order["data"]["fields"]["papierkramInvoiceStatus"] == "Bezahlt"
                else "Entwurf"
                if order["data"]["fields"]["papierkramInvoiceStatus"] == "Entwurf"
                else "Ausgeliefert"
            )
            for order in import_payload["orders"]
        ),
        "papierkram_source_statuses_preserved": {
            order["data"]["fields"]["papierkramInvoiceStatus"]
            for order in import_payload["orders"]
        }
        == {"Entwurf", "Bezahlt", "Storniert", "Teilweise bezahlt", "Unbezahlt", "Gemahnt"},
        "existing_status_correction_retained_but_not_started": "installPapierkramStatusCorrection" in javascript
        and "fields.papierkramImported==='1'" in javascript
        and "!manuallyChanged" in javascript
        and "void installPapierkramUpdates(" not in javascript
        and "dataset.sehviaPapierkramStartupUpdates='disabled-statistics-cockpit-31066'" in javascript,
        "central_order_status_catalog": all(
            marker in domain
            for marker in (
                "id: 'Entwurf'",
                "id: 'Kostenvoranschlag'",
                "id: 'Auftragsbestätigung'",
                "id: 'Bestellt'",
                "id: 'Fertigung'",
                "id: 'Abholbereit'",
                "id: 'Versand'",
                "id: 'Ausgeliefert'",
            )
        )
        and all(
            marker in html
            for marker in (
                "<option>Entwurf</option>",
                "<option>Kostenvoranschlag</option>",
                "<option>Auftragsbestätigung</option>",
                "<option>Fertigung</option>",
                "<option>Abholbereit</option>",
                "<option>Versand</option>",
                "<option>Ausgeliefert</option>",
            )
        ),
        "legacy_statuses_read_mapped": all(
            marker in domain
            for marker in (
                "'in fertigung': 'Fertigung'",
                "'in bearbeitung': 'Fertigung'",
                "'in anpassung': 'Fertigung'",
                "'eingetroffen': 'Abholbereit'",
                "'termin vereinbart': 'Abholbereit'",
                "'versendet': 'Versand'",
                "'verschickt': 'Versand'",
                "'abgegeben': 'Ausgeliefert'",
                "'abgeschlossen': 'Ausgeliefert'",
                "'completed': 'Ausgeliefert'",
                "'bezahlt': 'Ausgeliefert'",
            )
        )
        and "function displayWorkflowOf(o){return canonicalLegacyStatusLabel(workflowOf(o))}" in html
        and "Statusprüfung erforderlich" in html,
        "paid_status_restoration_evidence_scoped": all(
            marker in javascript
            for marker in (
                "sehviaOrderStatusProtectionFix20260822V2",
                "importedPaid=imported&&invoiceStatus==='Bezahlt'",
                "evidencedLegacyPaid=paymentStatus==='Bezahlt'&&baselineMigrated",
                "restoredPaidStatuses",
            )
        ),
        "native_webview_pdf": all(
            marker in dex
            for marker in (
                b"Landroid/print/SehViaPdfWriter;",
                b"createPrintDocumentAdapter",
                b"composeEmailWithPdfs",
                b"ISO_A4",
                b"ISO_A5",
                b"NO_MARGINS",
                b"600 dpi",
            )
        ),
        "legacy_raster_pdf_removed": b"Landroid/graphics/pdf/PdfDocument;"
        not in dex,
        "native_pdf_attachment_names": all(
            marker in dex
            for marker in (
                b"PdfFileProvider",
                b"_display_name",
                b"shared-pdf",
                b"content://de.sehvia.optik.pdfprovider/",
                b"UUID",
            )
        ),
        "main_prism_fields": all(
            marker in html
            for marker in (
                "rPrismEnabled",
                "rPrism",
                "rPrismBase",
                "lPrismEnabled",
                "lPrism",
                "lPrismBase",
                'max="359"',
            )
        ),
        "repair_rx_and_old_order_import": all(
            marker in javascript
            for marker in (
                "repair_rSph",
                "repair_lSph",
                "repair_rPrismEnabled",
                "repair_lPrismEnabled",
                "repair_rxSource",
                "repair_rxCopy",
                "copyRepairRxFromSelectedOrder",
            )
        ),
        "repair_action_parity": all(
            marker in javascript
            for marker in (
                "repairView",
                "repairDuplicate",
                "repairSaveStatus",
                "repairPrintOrder",
                "repairPrintReceipt",
                "repairInvoice",
                "installRepairOrderParity();",
                "sehviaPrintUnifiedRoll57",
            )
        ),
        "contact_direct_pricing": all(
            marker in html
            for marker in (
                "contactPriceDirect",
                "clRQuantity",
                "clRUnitPrice",
                "clLQuantity",
                "clLUnitPrice",
                "clCarePrice",
                "clAdditionalServices",
                "clWorkflowStatus",
            )
        ),
        "contact_invoice_itemization": all(
            marker in invoice_cockpit
            for marker in (
                "push('contact-lens-' + side.toLowerCase()",
                "push('contact-care'",
                "push('contact-additional'",
                "delta < 0 ? 'discount' : 'manual-adjustment'",
            )
        ),
        "contact_roll_itemization": "const contactItems=isContact?defaultInvoiceItems(f).map"
        in javascript
        and "contactItems.length?contactItems" in javascript,
        "special_invoice_layout": "const detailRows=(data.detailsRows||[])"
        in javascript
        and "<tbody>${detailRows}${itemRows}</tbody>" in javascript,
        "separate_linear_workflows": (
            "contact:[['customer','Kundendaten'],['needs','Anamnese'],['vision','Visus'],['screenTests','Zusatztests'],['refraction','Refraktion'],['advice','Beratung'],['contactLenses','Produkt und Preis'],['finish','Abschluss']]"
            in javascript
            and "glasses:[['customer','Kundendaten'],['needs','Anamnese'],['vision','Visus'],['screenTests','Zusatztests'],['refraction','Refraktion'],['advice','Beratung'],['product','Produkt und Preis'],['finish','Abschluss']]"
            in javascript
        ),
        "controlled_order_recycle_bin": all(
            marker in javascript
            for marker in (
                "installOrderRecycleBin();",
                "moveOrderToRecycleBin",
                "permanentlyDeleteOrderFromRecycleBin",
                "data-recycle-restore",
                "data-recycle-delete",
            )
        ),
        "customer_duplicate_merge": all(
            marker in javascript
            for marker in (
                "Dubletten suchen &amp; zusammenführen",
                "customerDuplicatePairs",
                "mergeCustomerRecords",
                "mergedCustomerRecords",
                "data-duplicate-survivor",
            )
        ),
        "customer_master_authoritative": all(
            marker in javascript
            for marker in (
                "function readCustomerMasterFromForm()",
                "function applyCustomerMasterToForm(source={})",
                "function readOnlyCustomerCandidates()",
                "async function createDirectDraft(master,type='glasses',options={})",
                "await waitForOrderStorageReady();",
                "validateCustomer.__sehviaCustomerFieldsOnly",
            )
        ),
        "conservative_customer_duplicates": all(
            marker in javascript
            for marker in (
                "function duplicateCustomerNameClose",
                "const reasons=duplicateCustomerReasons(fields,candidate);",
                "const reasons=duplicateCustomerReasons(masters[left],masters[right]);",
                "if((!exactName&&!fuzzyName)||(!birth&&!address&&!email&&!phone))return[];",
                "const normalizeEmail=value=>text(value).trim().toLocaleLowerCase('de');",
                "const normalizePhone=value=>text(value).replace(/\\D/g,'');",
            )
        ),
        "reviewable_finish_validation": all(
            marker in html
            for marker in (
                "Rote fachliche Abweichungen geprüft und als fachlich richtig bestätigt.",
                "confirmProfessionalDeviations",
                "professionalReviewFingerprint",
                "professionalReviewConfirmedAt",
                "professionalReviewSummary",
                "window.sehviaValidationGate",
                "professionalReviewOk",
                "structuralOk",
            )
        ),
        "mixed_sign_confirmation": all(
            marker in html
            for marker in (
                "confirmMixedSigns",
                "mixedSignStatus",
                "mixedSignReviewFingerprint",
                "mixedSignReviewConfirmedAt",
                "clearMixedSignReview",
                "mixed-sign-review",
            )
        ),
        "mixed_sign_inline_release": all(
            marker in html
            for marker in (
                "Werte stimmen – bestätigen",
                "data-confirm-mixed-sign",
                "mixed-sign-inline-confirm",
                "function focusValidationGateBlock(decision)",
                "window.sehviaFocusValidationGateBlock=focusValidationGateBlock",
                "mixed confirmed",
            )
        ),
        "duplicate_finish_gate": (
            "window.sehviaCustomerDuplicateBlocked=()=>duplicateBlocked(true);"
            in javascript
            and "Dublettenprüfung" in html
            and "window.sehviaCustomerDuplicateBlocked?.()===true" in html
            and "validateCustomer.__sehviaCustomerFieldsOnly||validateCustomer"
            in html
        ),
        "repair_mixed_sign_confirmation": all(
            marker in javascript
            for marker in (
                "repairOppositeSignConfirmedFingerprint",
                "repairOppositeSignConfirmedAt",
                "repairOppositeSignFingerprint",
                "ensureRepairOppositeSignConfirmation",
                "guardStoredRepairAction",
            )
        ),
        "repair_integer_axis_validation": (
            "!Number.isInteger(axisNo)||axisNo<0||axisNo>180" in javascript
            and "muss eine ganze Zahl zwischen 0 und 180 Grad sein" in javascript
        ),
        "print_validation_gate": (
            javascript.count("const gate=window.sehviaValidationGate") >= 2
            and javascript.count("if(!gate?.allowed)") >= 2
            and "function installGlobalPrintChooserValidationGate()" in javascript
            and "printWorkshopConfirmation=wrapped" in javascript
            and "calc();let v=renderValidation(),decision=window.sehviaValidationGate(v,{requireJointConfirmation:false})"
            in html
        ),
        "central_order_domain": all(
            marker in domain
            for marker in (
                "var STATUS_CATALOG",
                "function normalizeOrder(order)",
                "function transitionOrder(order, target, context)",
                "function saveOrderContent(order, patch, context)",
                "function duplicateOrder(source, context)",
                "function ensureInvoiceIdentity(order, context)",
                "function resolveOrderStatus(order, target, context)",
                "function mergeOrder(base, local, remote, context)",
            )
        ),
        "domain_status_integrated": all(
            marker in html
            for marker in (
                'sehvia-domain.js?v=310.66',
                "domainConsistencyError",
                "api.resolveOrderStatus",
                "api.isTransitionAllowed(current,status,'status-selected')",
                "api.saveOrderContent(previous",
            )
        )
        and all(
            marker in javascript
            for marker in (
                "function installDomainOrderLifecycle()",
                "contact-order-placed",
                "house-visit-completed",
                "oneDriveMergeConflict",
                "resolveOneDriveConflict",
            )
        ),
        "safe_recovery_mode": all(
            marker in recovery
            for marker in (
                "sehviaRecoveryPre31046V1",
                "sehviaRecoveryResolved31046V1",
                "Es wurde nichts automatisch wiederhergestellt.",
                "Rettungsdatei als JSON exportieren",
                "WIEDERHERSTELLEN",
                "function buildRestoredUnion",
                "function removeMatchingTombstones",
                "function continueLocally",
                "config.autoSync = false",
                "saveTextWithCallback",
                "sehviaNativeSaveTextResult",
                "await downloadJson",
                "state.exportedAt = '';",
                "inventoryPromise = null;",
                "sehviaRecoveryExportReceipt31047V1",
                "sehviaRecoveryPendingExport31047V1",
            )
        ),
        "recovery_restore_feedback": all(
            marker in recovery
            for marker in (
                "Die Wiederherstellung wurde nicht gestartet:",
                "sehviaRecoveryRequirements",
                "sehviaRecoveryCommit",
                "confirmationPhrase",
                "Jetzt lokal wiederherstellen",
                "event.key !== 'Enter'",
            )
        ),
        "native_recovery_export_confirmation": all(
            marker in dex
            for marker in (
                b"saveTextWithCallback",
                b"sehviaNativeSaveTextResult",
                b"Speichern wurde abgebrochen.",
            )
        ),
        "recovery_startup_guards": (
            '<script src="sehvia-recovery.js?v=310.66"></script>' in html
            and html.index('sehvia-recovery.js?v=310.66')
            < html.index('async function initStorage()')
            and html.count("!window.SEHVIA_RECOVERY_MODE") >= 4
            and javascript.count("if(!window.SEHVIA_RECOVERY_MODE)") >= 2
            and "window.sehviaRecovery?.configureAdapters" in javascript
            and "readLocalRaw(EXPLICIT_REQUEST_KEY) === '1'" in recovery
            and "#sehviaRecoveryOverlay[hidden],#sehviaRecoveryOpen[hidden]" in recovery
            and "pointer-events:none!important" in recovery
        ),
        "recycle_data_overwrite_removed": (
            "await dbSet('orders',finalOrders)" not in javascript
            and "jobs.push(dbSet('orders',list))" not in javascript
        ),
        "onedrive_initial_honors_auto_sync": (
            "if(config.autoSync&&config.refreshToken&&config.passphrase)" in javascript
        ),
        "phase2_core_fingerprint": hashlib.sha256(core_bytes).hexdigest()
        == "be91c91aa9714eb1461174c20ce3d579808d4189b8f0fd7858ea4a1db56eec0c",
        "phase2_adapter_fingerprint": hashlib.sha256(adapter_bytes).hexdigest()
        == "e43a2356bcde4c11e6df3adbab28c7c57bd32837fd888771b43a7d426e4619fe",
        "phase2_integration_fingerprint": hashlib.sha256(integration_bytes).hexdigest()
        == "118770d116de4f4323d1b13b23e8c0c0b95fc1a89cac170ee9d60dfcf1c10cd3",
        "phase2_compact_review_panel": all(
            marker in integration
            for marker in (
                "function aggregateReviewItems(items)",
                "details.open = false;",
                "MAX_VISIBLE_REVIEW_ROWS = 4",
                "Stornierte Aufträge",
                "Altbestand geprüft",
                "Weitere Altbestandsprüfung",
                "max-height:32vh",
                "sehvia-core-collapsed",
                "Prüfdetails anzeigen",
            )
        ),
        "phase2_runtime_disabled": (
            "window.SEHVIA_CORE_READ_AUTHORITY_APPROVED=false;" in html
            and "window.SEHVIA_CORE_RUNTIME_DISABLED='statistics-cockpit-3.10.66';" in html
            and '<script src="sehvia-app.js?v=310.66"></script>' in html
            and '<script src="sehvia-core.js' not in html
            and '<script src="sehvia-core-adapter.js' not in html
            and '<script src="sehvia-core-integration.js' not in html
            and "addEventListener('sehvia-core-integration-status'" not in html
            and "#sehviaCoreIntegrationPanel{display:none!important;pointer-events:none!important}" in html
        ),
        "phase2_service_worker_assets": (
            "sehvia-offline-v310-66" in service_worker
            and all(
                marker in service_worker
                for marker in (
                    "./papierkram-import-data.js?v=310.66",
                    "./sehvia-core.js?v=310.66",
                    "./sehvia-core-adapter.js?v=310.66",
                    "./sehvia-core-integration.js?v=310.66",
                    "./sehvia-statistics-core.js?v=310.66",
                    "./sehvia-statistics-cockpit.js?v=310.66",
                )
            )
        ),
        "phase2_read_only_authority": all(
            marker in adapter
            for marker in (
                "coreWrites: false",
                "WRITE_ACTIVATION_FORBIDDEN",
                "flags.coreWrites = false;",
                "sehviaCorePreIntegrationSnapshotV1",
            )
        )
        and all(
            marker in integration
            for marker in (
                "SEHVIA_CORE_READ_AUTHORITY_APPROVED",
                "coreWrites: false",
                "READ_ACTIVE",
                "REVIEW_REQUIRED",
            )
        ),
        "phase2_draft_generation_guard": all(
            marker in adapter
            for marker in (
                "function sourceMaterial(raw)",
                "delete material.idb.draft;",
                "String(record && record.key || '') !== 'draft'",
                "function fullBackupSourceDigest(inventory)",
                "backupSourceDigest: fullBackupSourceDigest(inventory)",
                "format: 'sehvia-core-ephemeral-reconciliation-checkpoint-v1'",
                "persistent: false",
                "generation: false",
                "writePerformed: false",
            )
        )
        and all(
            marker in integration
            for marker in (
                "AUTO_REFRESH_MAX_PROJECTED_ENTITIES = 250",
                "AUTO_REFRESH_MAX_INCOMING_ORDERS = 100",
                "AUTO_REFRESH_MAX_INCOMING_CUSTOMERS = 250",
                "manualRefreshRequired: decision.allowed !== true",
            )
        ),
        "previous_measurement_visible_proposal_removed": (
            "REFRACTION_SUGGESTION_FIELDS" not in domain
            and "CENTERING_SUGGESTION_FIELDS" not in domain
            and "selectLatestMeasurementSources" not in domain
            and "previousMeasurementSuggestion" not in javascript
            and "previousMeasurementSnapshot" not in javascript
            and "visibleMeasurementSuggestion" not in javascript
        ),
        "web_version_consistent": (
            "SEHVIA_APP_VERSION={code:31066,name:'3.10.66'}" in javascript
            and "sehvia-offline-v310-66" in service_worker
            and "sehvia-app.js?v=310.66" in html
            and "sehvia-domain.js?v=310.66" in html
            and "sehvia-recovery.js?v=310.66" in html
            and "sehvia-invoice-cockpit-core.js?v=310.66" in html
            and "sehvia-statistics-core.js?v=310.66" in html
            and "sehvia-statistics-cockpit.js?v=310.66" in html
            and "papierkram-import-data.js?v=310.66" in html
            and "sehvia-invoice-cockpit-core.js?v=310.66" in service_worker
            and "sehvia-statistics-core.js?v=310.66" in service_worker
            and "sehvia-statistics-cockpit.js?v=310.66" in service_worker
            and "sehvia-core.js?v=310.66" in service_worker
            and "sehvia-core-adapter.js?v=310.66" in service_worker
            and "sehvia-core-integration.js?v=310.66" in service_worker
            and b"SehViaAndroid/3.10.66" in dex
            and b"SehViaAndroid/3.10.61" not in dex
            and b"SehViaAndroid/3.10.60" not in dex
            and b"SehViaAndroid/3.10.59" not in dex
            and b"SehViaAndroid/3.10.58" not in dex
            and b"SehViaAndroid/3.10.56" not in dex
            and b"SehViaAndroid/3.10.55" not in dex
            and b"SehViaAndroid/3.10.54" not in dex
            and b"SehViaAndroid/3.10.53" not in dex
            and b"SehViaAndroid/3.10.52" not in dex
            and b"SehViaAndroid/3.10.40" not in dex
            and b"appVersion=3.10.66" in dex
        ),
        "statistics_cockpit_complete": (
            "function buildModelAsync(sources, hooks)" in statistics_core
            and "function reportFromModel(model, options)" in statistics_core
            and "function aggregateExport(report)" in statistics_core
            and "function openCockpit(event)" in statistics_cockpit
            and "function renderMetrics()" in statistics_cockpit
            and "function renderSections()" in statistics_cockpit
            and "function openDetail(title, records, explanation)" in statistics_cockpit
            and "function exportCsv(event)" in statistics_cockpit
            and "function exportJson(event)" in statistics_cockpit
            and "function printStats(event)" in statistics_cockpit
            and "Statistik-Cockpit" in statistics_cockpit
        ),
        "statistics_cockpit_read_only": (
            "window.sehviaReadStatisticsData" in javascript
            and "saveOrders" not in statistics_cockpit
            and "saveCustomerMasters" not in statistics_cockpit
            and "refreshSimplyBook" not in statistics_cockpit
            and "fetch(" not in statistics_cockpit
            and "indexedDB" not in statistics_cockpit
            and "MutationObserver" not in statistics_cockpit
        ),
        "invoice_cockpit_complete": (
            "function buildRecords(orders, customers, nowValue)" in invoice_cockpit
            and "function filterSort(records, options)" in invoice_cockpit
            and "function normalizePhone(value, defaultCountry)" in invoice_cockpit
            and "function installInvoiceCockpit()" in javascript
            and "function prepareInvoiceCockpitEmail(record)" in javascript
            and "function prepareInvoiceCockpitWhatsApp(record)" in javascript
            and "function handleInvoiceCockpitDetailAction(event)" in javascript
            and "data-invoice-communication-send" in javascript
            and "composeEmailWithPdf(recipient,subject,message,file,invoiceDocument(record.invoice))" in javascript
            and b"openWhatsApp" in dex
        ),
        "invoice_cockpit_read_only": (
            "let invoiceCockpitRecords=[]" in javascript
            and "Das Cockpit verändert keine Rechnungs-, Zahlungs- oder Auftragsstatus." in javascript
            and "function invoiceCockpitAssociationBlocked(record)" in javascript
        ),
        "payment_booking_and_installment_plan": (
            "function createPaymentBooking(existing, input)" in invoice_cockpit
            and "function createPaymentReversal(existing, input)" in invoice_cockpit
            and "function paymentProjection(invoiceAmount, ledger, baselinePaid)" in invoice_cockpit
            and "function buildInstallmentPlan(input)" in invoice_cockpit
            and "function createInstallmentPlanVersion(existing, input)" in invoice_cockpit
            and "function prepareInvoiceCockpitPayment(record" in javascript
            and "async function persistInvoicePaymentLedger(record,ledger)" in javascript
            and "data-invoice-payment-book" in javascript
            and "Entwurf – rechtliche Freigabe ausstehend" in invoice_cockpit
        ),
        "quote_rate_plan_print_unblocked": (
            "if(button.id==='createInvoice'&&isQuoteOrder(order))" in javascript
            and "if((button.id==='completeOrder'||button.id==='createInvoice')&&isQuoteOrder(order))" not in javascript
            and "if(!button||button.matches('#paymentPlanPrint'))return" in javascript
            and "Rechnung und Ratenzahlung werden erst nach der namentlichen Freigabe" not in javascript
        ),
        "quote_approval_legacy_number_conflict_safe": (
            "allowExistingNumberConflicts:true" in javascript
            and "allowExistingConflicts: context.allowExistingNumberConflicts === true" in domain
            and "if (options.allowExistingConflicts !== true) assertNoExistingNumberConflicts(kind, records)" in domain
            and "assertPublicNumberUnique(kind, number, records, next.id)" in domain
        ),
        "complete_invoice_positions_and_shipping": (
            "function buildInvoiceItems(fields)" in invoice_cockpit
            and "function validateInvoicePositions(items, total)" in invoice_cockpit
            and "shippingCost" in invoice_cockpit
            and "Fahrtkosten" in invoice_cockpit
            and 'id="shippingCost"' in html
            and "Versandkosten dürfen nicht negativ sein." in html
        ),
        "central_navigation_contract": all(
            marker in javascript
            for marker in (
                "const navigateTo=async(target,context={})",
                "window.navigateTo=navigateTo",
                "window.SEHVIA_NAVIGATION_LOG=navigationLog",
                "NO_BOUND_USER_ACTION",
                "window.sehviaBack=",
                "window.sehviaHandleAndroidBack=",
            )
        ),
        "direct_new_order_navigation": all(
            marker in javascript
            for marker in (
                "async function createDirectDraft(master,type='glasses',options={})",
                "function openDirectDraft(entry,type='glasses',actionId='',options={})",
                "Kein Altauftrag wird geöffnet oder verändert.",
                "function newTechnicalOrderId(type)",
                "function nextDirectDraftNumber()",
            )
        ),
        "refraction_starter_choice": all(
            marker in javascript
            for marker in (
                "const refractionStarterFields=",
                "function openRefractionStarterChoice",
                "Ohne alte Refraktion starten",
                "refractionChoiceMade:true",
            )
        ),
        "order_created_sort": all(
            marker in html
            for marker in (
                'id="orderSort"',
                'value="created-desc"',
                'value="created-asc"',
                "o.createdAt||o.data?.fields?.date",
            )
        ),
        "all_status_filter_clears_dashboard": all(
            marker in javascript
            for marker in (
                "function clearDashboardStatusFilter()",
                "control.addEventListener('input',clearManualFilter)",
                "control.addEventListener('change',clearManualFilter)",
            )
        ),
    }

if len(sys.argv) > 2:
    with zipfile.ZipFile(apk_path) as current_apk, zipfile.ZipFile(
        sys.argv[2]
    ) as previous_apk:
        checks["resources_arsc_unchanged"] = current_apk.read(
            "resources.arsc"
        ) == previous_apk.read("resources.arsc")

print(json.dumps(checks, ensure_ascii=False, indent=2))
if not all(checks.values()):
    raise SystemExit(1)
