/**
 * Nepali translations owned by the "misc2" sweep.
 *
 * Flat map keyed by the exact `t('ns.key', 'English')` path used in the
 * components. Merged into `neExtra` by `../ne-extra.ts`; a value here
 * wins over `ne.ts`.
 */
export const nePartMisc2: Record<string, string> = {
  // ── SetupWizard · fiscal year step ──
  'setup.addFiscalPeriod': 'आर्थिक अवधि थप्नुहोस्',
  'setup.startDate': 'सुरु मिति',
  'setup.endDate': 'अन्त्य मिति',
  'setup.labelOptional': 'लेबल (वैकल्पिक)',
  'setup.dateFormatHint': 'ढाँचा: YYYY-MM-DD',
  'setup.invalidBsDate': 'अवैध BS मिति',
  'setup.addYear': 'वर्ष थप्नुहोस्',
  'setup.fiscalYearsHeading': 'आर्थिक वर्षहरू',
  'setup.workingColumn': 'कार्यरत',
  'setup.labelColumn': 'लेबल',
  'setup.startColumn': 'सुरु',
  'setup.endColumn': 'अन्त्य',
  'setup.statusColumn': 'स्थिति',
  'setup.statusActiveWorking': 'सक्रिय (कार्यरत)',
  'setup.statusOpen': 'खुला',
  'setup.statusClosed': 'बन्द',
  'setup.save': 'सुरक्षित',
  'setup.viewOnly': 'हेर्ने-मात्र',
  'setup.reopenYear': 'वर्ष पुनः खोल्नुहोस् (खुला बनाउनुहोस्)',
  'setup.closeYear': 'वर्ष बन्द गर्नुहोस्',
  'setup.editYear': 'वर्ष सम्पादन गर्नुहोस्',
  'setup.deleteYear': 'वर्ष मेट्नुहोस्',
  'setup.activeWorkingYear': 'सक्रिय कार्यरत वर्ष',
  'setup.viewOnlyMode': 'हेर्ने-मात्र मोड',
  'setup.setActiveWorkingYear': 'सक्रिय कार्यरत वर्ष बनाउनुहोस्',

  // ── SetupWizard · child companies ──
  'setup.childrenCompanies': 'सह-कम्पनीहरू',
  'setup.enabled': 'सक्षम',
  'setup.disabled': 'निष्क्रिय',
  'setup.toggleChildrenAria': 'सह-कम्पनीहरू सक्षम वा निष्क्रिय गर्नुहोस्',
  'setup.addChildCompany': 'सह-कम्पनी थप्नुहोस्',
  'setup.noChildCompanies': 'अझै कुनै सह-कम्पनी थपिएको छैन',
  'setup.colNameCode': 'नाम र कोड',
  'setup.panShort': 'प्यान',
  'setup.colContact': 'सम्पर्क',
  'setup.deleteChildCompany': 'सह-कम्पनी मेट्नुहोस्',

  // ── SetupWizard · seed table step ──
  'setup.noRecordsFound': 'कुनै रेकर्ड भेटिएन',
  'setup.seedingDisabledViewOnly': 'नमुना डाटा भर्ने बन्द (हेर्ने-मात्र)',
  'setup.editRow': 'सम्पादन',
  'setup.deleteRow': 'मेट्नुहोस्',

  // ── SetupWizard · company creator / directory / flow choice ──
  'setup.close': 'बन्द गर्नुहोस्',
  'setup.companyNamePlaceholder': 'जस्तै: ABC कम्पनी वा Syasyah Samaj',
  'setup.companyCodePlaceholder': 'जस्तै: ABC वा SYASYA',
  'setup.addressPlaceholder': 'जस्तै: काठमाडौँ, नेपाल',
  'setup.createCompanyContinue': 'कम्पनी सिर्जना गरी जारी राख्नुहोस्',
  'setup.addParentCompany': 'अभिभावक कम्पनी थप्नुहोस्',
  'setup.searchOrgsPlaceholder': 'नाम, कोड वा PAN अनुसार संस्था खोज्नुहोस्…',
  'setup.noSubCompanies': 'अझै कुनै सह-कम्पनी छैन।',
  'setup.selectAndContinue': 'छानी जारी राख्नुहोस्',
  'setup.companyProfileSaved': 'कम्पनी प्रोफाइल सुरक्षित भयो',
  'setup.closeDialog': 'डायलग बन्द गर्नुहोस्',
  'setup.continueParent': 'अभिभावकबाट जारी राख्नुहोस्',
  'setup.parentCoaRequired': 'अभिभावकको खाता तालिका आवश्यक',
  'setup.parentCoaRequiredBody':
    'सह-शाखा अनबोर्ड गर्नु अघि कृपया अभिभावक कम्पनीको सेटअप (खाता प्रकार र खाता तालिका) पूरा गर्नुहोस्।',
  'setup.onboard': 'अनबोर्ड',

  // ── Members ──
  'members.logoAlt': 'लोगो',
  'members.orgNameLatin': 'स्यस्यः समाज, यल',
  'members.placeholderFullName': 'जस्तै: राम बहादुर श्रेष्ठ',
  'members.placeholderQualification': 'जस्तै: एमबीए, पीएचडी',
  'members.placeholderOccupation': 'जस्तै: इन्जिनियर',
  'members.placeholderOffice': 'जस्तै: नेपाल टेलिकम',
  'members.dateFormatHint': 'ढाँचा: YYYY-MM-DD',

  // ── Fixed assets (CSV export headers) ──
  'fixedAssets.colCode': 'कोड',
  'fixedAssets.colName': 'नाम',
  'fixedAssets.colCategory': 'कोटि',
  'fixedAssets.colLocation': 'स्थान',
  'fixedAssets.colStatus': 'स्थिति',
  'fixedAssets.colPurchaseDate': 'खरिद मिति',
  'fixedAssets.colPurchaseCost': 'खरिद लागत',
  'fixedAssets.colSalvageValue': 'अवशिष्ट मूल्य',
  'fixedAssets.colUsefulLife': 'उपयोगी आयु (वर्ष)',
  'fixedAssets.colAccumulatedDep': 'संचित ह्रास',
  'fixedAssets.colNetBookValue': 'खुद पुस्तक मूल्य',
  'fixedAssets.colDepreciatedPct': 'ह्रास भएको %',

  // ── Chart of Accounts module shell ──
  'coa.moduleTitle': 'खाता तालिका',
  'coa.moduleGuideDesc':
    'एउटै मोड्युलले खाता तालिका व्यवस्थापन गर्छ: सक्रिय कम्पनीका खाता, तिनलाई समूहीकरण गर्ने शीर्षकहरू, अभिभावक कम्पनीका टेम्प्लेट र शाखाहरूलाई अभिभावकमा समेकन गर्ने म्यापिङहरू।',
  'coa.moduleGuideTip1':
    'दायरा कम्पनी स्विचरले तय गर्छ — शाखा प्रयोगकर्ताले आफ्नै कम्पनी मात्र देख्छन् र सम्पादन गर्छन्।',
  'coa.moduleGuideTip2':
    'ताल्चा लागेका फिल्डको अर्थ खातामा पहिले नै पोस्टिङ छ; पुनर्वर्गीकरण नगरी नयाँ खाता सिर्जना गर्नुहोस्।',
  'coa.moduleGuideTip3':
    'शीर्षक र टेम्प्लेट साझा संरचना हुन्। नयाँ साझा शीर्षक चाहिए प्रशासकलाई सोध्नुहोस्।',
  'coa.sectionsAria': 'खाता तालिकाका खण्डहरू',
  'coa.headingsPaneTitle': 'खाता शीर्षकहरू',
  'coa.headingsPaneBody':
    'एकीकृत शीर्षक व्यवस्थापक आगामी चरणमा आउनेछ। त्यतिन्जेल शीर्षकहरू खाता पृष्ठबाट सिर्जना गरिन्छन्।',
  'coa.cannotDeleteTitle': 'खाता मेट्न सकिँदैन',
  'coa.standardChartReady': 'मानक खाता तालिका तयार भयो',
  'coa.viewModeAria': 'दृश्य मोड',
  'coa.refreshAccountsAria': 'खाताहरू पुनः लोड गर्नुहोस्',
  'coa.noAccountsYet': 'यो कम्पनीमा अझै कुनै खाता छैन',

  // ── Company hierarchy widgets ──
  'company.subCompany': 'सह-कम्पनी',
  'company.hierarchyAria': 'कम्पनी पदानुक्रम',
  'company.filterAll': 'सबै',
  'company.filterParents': 'अभिभावक कम्पनीहरू',
  'company.filterChildren': 'सह-कम्पनीहरू',
  'company.clear': 'खाली गर्नुहोस्',
}
