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
    navigation = apk.read("assets/www/sehvia-navigation.js").decode("utf-8")
    core_bytes = apk.read("assets/www/sehvia-core.js")
    adapter_bytes = apk.read("assets/www/sehvia-core-adapter.js")
    integration_bytes = apk.read("assets/www/sehvia-core-integration.js")
    core = core_bytes.decode("utf-8")
    adapter = adapter_bytes.decode("utf-8")
    integration = integration_bytes.decode("utf-8")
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
        "customer_lifecycle": "installCustomerMasterLifecycle();" in javascript
        and "ensureCompletedCustomerNumbers" in javascript,
        "drafts_not_customers": "order.status==='draft'&&!text(f.customerNo).trim()"
        in javascript,
        "automatic_customer_number": "nextCustomerNo" in javascript,
        "customer_deletion": "data-master-delete" in javascript
        and "deleteCustomerMaster" in javascript,
        "cloud_customer_deletion": "deletedCustomers" in javascript
        and "oneDriveDeletedCustomers" in javascript,
        "previous_measurements": "customerMeasurementOrder" in javascript,
        "shared_workflow": "Produkt und Preis" in javascript
        and "Zusatztests" in javascript,
        "non_prescription_glasses": 'id="nonPrescriptionGlasses"' in html
        and "Sonnenbrille ohne Stärke" in html,
        "papierkram_migration": "installPapierkramMigration" in javascript
        and "sehviaPapierkramMigrationReport" in javascript,
        "historical_invoices_preserved": "f.papierkramImported&&saved" in javascript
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
            marker in javascript
            for marker in (
                "kind:'contact-lens-'+side.toLowerCase()",
                "contact-care",
                "contact-additional",
                "contact-adjustment",
            )
        ),
        "contact_roll_itemization": "const contactItems=isContact?defaultInvoiceItems(f).map"
        in javascript
        and "contactItems.length?contactItems" in javascript,
        "special_invoice_layout": "const detailRows=(data.detailsRows||[])"
        in javascript
        and "<tbody>${detailRows}${itemRows}</tbody>" in javascript,
        "separate_linear_workflows": (
            "contact:[['customer','Kundendaten'],['contactLenses','Kontaktlinsen und Preis'],['finish','Abschluss']]"
            in html
            and "glasses:[['customer','Kundendaten'],['needs','Anamnese'],['vision','Visus'],['screenTests','Zusatztests'],['refraction','Refraktion'],['product','Produkt und Preis'],['finish','Abschluss']]"
            in html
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
                "function prepareOrderForCustomerMaster(master,source)",
                "applyCustomerMasterToForm(master);",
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
            and "calc();let v=renderValidation(),decision=window.sehviaValidationGate(v)"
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
                'sehvia-domain.js?v=310.44',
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
            '<script src="sehvia-recovery.js?v=310.44"></script>' in html
            and html.index('sehvia-recovery.js?v=310.44')
            < html.index('async function initStorage()')
            and html.count("!window.SEHVIA_RECOVERY_MODE") >= 4
            and javascript.count("if(!window.SEHVIA_RECOVERY_MODE)") >= 4
            and "window.sehviaRecovery?.configureAdapters" in javascript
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
        == "81ddbca2d1907626e827e8f7c32b5eb862808b63339987d702ce69edaf8c3559",
        "phase2_integration_fingerprint": hashlib.sha256(integration_bytes).hexdigest()
        == "c20850cd2a4a36bda8eadb693e4403fbc21f34e565a7d11df7616cc62a9d55a7",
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
        "phase2_script_order": all(
            marker in html
            for marker in (
                '<script src="sehvia-navigation.js?v=310.44"></script>',
                '<script src="sehvia-app.js?v=310.44"></script>',
                "window.SEHVIA_CORE_READ_AUTHORITY_APPROVED=true;",
                '<script src="sehvia-core.js?v=310.44"></script>',
                '<script src="sehvia-core-adapter.js?v=310.44"></script>',
                '<script src="sehvia-core-integration.js?v=310.44"></script>',
            )
        )
        and html.index('sehvia-navigation.js?v=310.44')
        < html.index('sehvia-app.js?v=310.44')
        < html.index('window.SEHVIA_CORE_READ_AUTHORITY_APPROVED=true;')
        < html.index('sehvia-core.js?v=310.44')
        < html.index('sehvia-core-adapter.js?v=310.44')
        < html.index('sehvia-core-integration.js?v=310.44'),
        "phase2_service_worker_assets": (
            "sehvia-offline-v310-44" in service_worker
            and all(
                marker in service_worker
                for marker in (
                    "./sehvia-navigation.js?v=310.44",
                    "./sehvia-core.js?v=310.44",
                    "./sehvia-core-adapter.js?v=310.44",
                    "./sehvia-core-integration.js?v=310.44",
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
        "navigation_guard": all(
            marker in navigation
            for marker in (
                "AUTOMATIC_NAVIGATION_BLOCKED",
                "function captureIntent(trigger, functionName)",
                "function deferIntent(key, trigger, functionName)",
                "function consumeDeferredIntent(key)",
                "function request(id, perform, options)",
                "previousMask",
                "newMask",
                "userAction",
            )
        )
        and "sehviaNavigationDebug?.request(id,perform,options)" in html
        and "consumeDeferredIntent('new-customer')" in javascript,
        "web_version_consistent": (
            "SEHVIA_APP_VERSION={code:98,name:'3.10.44'}" in javascript
            and "sehvia-offline-v310-44" in service_worker
            and "sehvia-navigation.js?v=310.44" in html
            and "sehvia-app.js?v=310.44" in html
            and "sehvia-domain.js?v=310.44" in html
            and "sehvia-recovery.js?v=310.44" in html
            and "sehvia-core.js?v=310.44" in html
            and "sehvia-core-adapter.js?v=310.44" in html
            and "sehvia-core-integration.js?v=310.44" in html
            and b"SehViaAndroid/3.10.44" in dex
            and b"SehViaAndroid/3.10.40" not in dex
            and b"appVersion=3.10.37" in dex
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
