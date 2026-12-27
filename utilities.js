// Who holds the buried services records in each part of Great Britain, and where to ask for them.
// Links only: none of these companies offers a direct download. The pages were looked up on
// 27 December 2026. Which company covers which postcode area is a guide, not the companies' own
// list: where an area is split, every company is given, the most likely one first.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.qprUtilities = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // type: all = one search for many companies, other = shown only for the areas listed.
  const providers = [
    { id: 'lsbud', type: 'all', name: 'LSBUD (LinesearchbeforeUdig)', url: 'https://lsbud.co.uk/', how: 'Free search after registering. It covers most electricity and gas networks, but few water companies.' },
    { id: 'thames', type: 'water', name: 'Thames Water Property Searches (water + sewer)', url: 'https://www.thameswater.co.uk/property-searches', how: 'Online, paid (price list on page); asset location search' },
    { id: 'affinity', type: 'water', name: 'Affinity Water (water only)', url: 'https://stakeholder.affinitywater.co.uk/retailers/mapping', how: 'Email maps@affinitywater.co.uk; free with streetworks documents, else £35+VAT' },
    { id: 'ses', type: 'water', name: 'SES Water (water only)', url: 'https://www.seswater.co.uk/developers/services/location-of-our-mains', how: 'Through LSBUD' },
    { id: 'southeast', type: 'water', name: 'South East Water (water only)', url: 'https://www.southeastwater.co.uk/help/water-supply/request-an-asset-plan/', how: 'Charged' },
    { id: 'southern', type: 'water', name: 'Southern Water (water + sewer)', url: 'https://www.southernwater.co.uk/building-and-developing/maps-and-searches/', how: 'Online via digdat, paid; free viewing at Worthing' },
    { id: 'anglian', type: 'water', name: 'Anglian Water incl. Hartlepool (water + sewer)', url: 'https://www.anglianwater.co.uk/developing/our-services/water-services/locating-our-assets', how: 'Online via digdat, paid; free viewing at Huntingdon' },
    { id: 'essexsuffolk', type: 'water', name: 'Essex & Suffolk Water (water only)', url: 'https://www.eswater.co.uk/maps', how: 'Email assetplans@eswater.co.uk, paid' },
    { id: 'cambridge', type: 'water', name: 'Cambridge Water (water only)', url: 'https://www.cambridge-water.co.uk/developer/get-connected/asset-records/', how: 'Online via LSBUD' },
    { id: 'southstaffs', type: 'water', name: 'South Staffs Water (water only)', url: 'https://www.south-staffs-water.co.uk/developer/get-connected/asset-records/', how: 'Online via LSBUD' },
    { id: 'severntrent', type: 'water', name: 'Severn Trent (water + sewer)', url: 'https://www.stwater.co.uk/building-and-developing/request-a-water-sewer-map/', how: 'Online via digdat, paid; statutory access free' },
    { id: 'hafren', type: 'water', name: 'Hafren Dyfrdwy (water + sewer)', url: 'https://www.hdcymru.co.uk/building-and-developing/request-a-water-sewer-map/', how: 'Online via digdat, paid; statutory access free' },
    { id: 'dcww', type: 'water', name: 'Dwr Cymru Welsh Water (water + sewer)', url: 'https://developers.dwrcymru.com/en/applications/property-searches-and-plans/locating-our-water-pipes-and-sewers', how: 'Request on the developer pages' },
    { id: 'wessex', type: 'water', name: 'Wessex Water (water + sewer)', url: 'https://maps.wessexwater.co.uk/webapps/request-a-map/', how: 'Online form, free' },
    { id: 'bristol', type: 'water', name: 'Bristol Water (water only)', url: 'https://www.bristolwater.co.uk/business-developers/new-supplies-and-mains/locate-existing-assets/', how: 'Email mapping.services@bristolwater.co.uk; cost not stated' },
    { id: 'southwest', type: 'water', name: 'South West Water, via Source for Searches (water + sewer)', url: 'https://www.sourceforsearches.co.uk/commercial/recommended/underground-asset-plan/', how: 'Online, paid, £24.86 inc VAT' },
    { id: 'bournemouth', type: 'water', name: 'Bournemouth Water, via Source for Searches (water only)', url: 'https://www.sourceforsearches.co.uk/commercial/recommended/bournemouth-water-asset-plan/', how: 'Online, paid, £12.43 inc VAT' },
    { id: 'portsmouth', type: 'water', name: 'Portsmouth Water, via LSBUD (water only)', url: 'https://lsbud.co.uk/', how: 'Online via LSBUD' },
    { id: 'uu', type: 'water', name: 'United Utilities Property Searches (water + sewer)', url: 'https://propertysearches.unitedutilities.com/plan-only/', how: 'Online, paid; free viewing by appointment' },
    { id: 'yorkshire', type: 'water', name: 'Yorkshire Water SafeMove (water + sewer)', url: 'https://www.safe-move.co.uk/map-order', how: 'Online, paid, from £30' },
    { id: 'northumbrian', type: 'water', name: 'Northumbrian Water (water + sewer)', url: 'https://www.nwl.co.uk/maps', how: 'Email plans@nwl.co.uk, paid' },
    { id: 'scottish', type: 'water', name: 'Scottish Water, via National One Call (water + sewer)', url: 'https://www.national-one-call.co.uk/swplans/', how: 'Online, paid, £37+VAT' },
    { id: 'ukpn', type: 'electric', name: 'UK Power Networks', url: 'https://www.ukpowernetworks.co.uk/safety-equipment/advice/request-plans-showing-where-electricity-cables-are', how: 'LSBUD online, or email plans@ukpowernetworks.co.uk' },
    { id: 'ssen', type: 'electric', name: 'SSEN Distribution', url: 'https://www.ssen.co.uk/power-cuts-emergencies/keeping-safe/underground-cables/', how: 'LSBUD online, or request from SSEN' },
    { id: 'nged', type: 'electric', name: 'National Grid Electricity Distribution', url: 'https://commercial.nationalgrid.co.uk/our-network/check-before-you-dig-location-of-our-cables-and-equipment/location-of-ngeds-equipment', how: 'Online via LSBUD; free for consultants, paid for resellers' },
    { id: 'spen', type: 'electric', name: 'SP Energy Networks, via LSBUD', url: 'https://lsbud.co.uk/', how: 'Free through LSBUD' },
    { id: 'enwl', type: 'electric', name: 'Electricity North West', url: 'https://www.enwl.co.uk/advice-and-support/line-search-before-you-dig/', how: 'Online via LSBUD; £30 per plan for consultants' },
    { id: 'npg', type: 'electric', name: 'Northern Powergrid SafeDig', url: 'https://www.northernpowergrid.com/safedig', how: 'Online, free, register; not an LSBUD member' },
    { id: 'cadent', type: 'gas', name: 'Cadent', url: 'https://cadentgas.com/digging-safely', how: 'Online via LSBUD' },
    { id: 'sgn', type: 'gas', name: 'SGN', url: 'https://www.sgn.co.uk/help-and-advice/digging-safely/damage-prevention/stage-two', how: 'LSBUD online or phone 0800 912 1722, free' },
    { id: 'wwu', type: 'gas', name: 'Wales & West Utilities', url: 'https://www.wwutilities.co.uk/services/dial-before-you-dig/our-mapping-service', how: 'Online via LSBUD, free' },
    { id: 'ngn', type: 'gas', name: 'Northern Gas Networks', url: 'https://www.northerngasnetworks.co.uk/gas-safety/digging-safely/', how: 'Online via LSBUD, or contact form' },
    { id: 'openreach', type: 'telecom', name: 'Openreach', url: 'https://www.openreach.com/building-developers-and-projects/locating-our-network', how: 'Online form, paid; emailed within 10 working days' },
    { id: 'vmo2', type: 'telecom', name: 'Virgin Media O2, via LSBUD', url: 'https://lsbud.co.uk/', how: 'Online via LSBUD; also sold on digdat' },
    { id: 'tfl', type: 'other', name: 'TfL and London Underground', url: 'https://tfl.gov.uk/info-for/urban-planning-and-construction/our-land-and-infrastructure/working-on-or-near-TfL-transport-assets-and-property', how: 'Ask by email with a location plan', areas: ['E', 'EC', 'N', 'NW', 'SE', 'SW', 'W', 'WC', 'BR', 'CR', 'EN', 'HA', 'IG', 'KT', 'RM', 'SM', 'TW', 'UB'] },
    { id: 'nationalgas', type: 'other', name: 'National Gas Transmission', url: 'https://www.nationalgas.com/our-businesses/working-near-our-assets', how: 'High-pressure gas mains, through LSBUD', areas: 'all' }
  ];
  // Postcode area: water and sewers | electricity | gas.
  const table = `
AB|scottish|ssen|sgn
AL|affinity thames|ukpn|cadent
B|severntrent southstaffs|nged|cadent
BA|wessex bristol|nged ssen|wwu sgn
BB|uu yorkshire|enwl npg|cadent
BD|yorkshire uu|npg enwl|ngn
BH|bournemouth wessex southern|ssen|sgn
BL|uu|enwl|cadent
BN|southern southeast|ukpn ssen|sgn
BR|thames|ukpn|sgn
BS|bristol wessex|nged|wwu
CA|uu|enwl|ngn
CB|cambridge anglian affinity|ukpn|cadent
CF|dcww|nged|wwu
CH|uu dcww severntrent hafren|spen|cadent wwu
CM|essexsuffolk affinity anglian thames|ukpn|cadent
CO|anglian affinity|ukpn|cadent
CR|thames ses|ukpn|sgn
CT|southern southeast affinity|ukpn|sgn
CV|severntrent|nged|cadent
CW|uu severntrent|spen nged enwl|cadent
DA|thames southern|ukpn|sgn
DD|scottish|ssen spen|sgn
DE|severntrent southstaffs|nged|cadent
DG|scottish|spen|sgn
DH|northumbrian|npg|ngn
DL|northumbrian yorkshire|npg|ngn
DN|yorkshire anglian severntrent|npg nged|cadent ngn
DT|wessex southwest|ssen nged|sgn wwu
DY|severntrent southstaffs|nged|cadent
E|thames|ukpn|cadent
EC|thames|ukpn|cadent
EH|scottish|spen|sgn
EN|thames affinity|ukpn|cadent
EX|southwest|nged|wwu
FK|scottish|spen ssen|sgn
FY|uu|enwl|cadent
G|scottish|spen ssen|sgn
GL|severntrent thames bristol wessex|nged ssen|wwu cadent
GU|thames southeast affinity southern|ssen ukpn|sgn
HA|affinity thames|ukpn ssen|cadent
HD|yorkshire|npg|ngn
HG|yorkshire|npg|ngn
HP|thames affinity anglian|ukpn ssen|cadent sgn
HR|dcww severntrent|nged|cadent wwu
HS|scottish|ssen|sgn
HU|yorkshire|npg|ngn
HX|yorkshire|npg|ngn
IG|thames essexsuffolk|ukpn|cadent
IP|anglian essexsuffolk|ukpn|cadent
IV|scottish|ssen|sgn
KA|scottish|spen|sgn
KT|thames ses affinity|ukpn ssen|sgn
KW|scottish|ssen|sgn
KY|scottish|spen|sgn
L|uu|spen|cadent
LA|uu|enwl|cadent ngn
LD|dcww|nged spen|wwu
LE|severntrent anglian|nged|cadent
LL|dcww hafren|spen|wwu
LN|anglian severntrent|nged npg|cadent
LS|yorkshire|npg|ngn
LU|affinity anglian thames|ukpn nged|cadent
M|uu|enwl|cadent
ME|southern southeast|ukpn|sgn
MK|anglian thames affinity|nged ukpn|cadent
ML|scottish|spen|sgn
N|thames affinity|ukpn|cadent
NE|northumbrian|npg|ngn
NG|severntrent anglian|nged|cadent
NN|anglian severntrent|nged|cadent
NP|dcww severntrent|nged|wwu
NR|anglian essexsuffolk|ukpn|cadent
NW|thames affinity|ukpn|cadent
OL|uu yorkshire|enwl npg|cadent
OX|thames anglian severntrent|ssen nged|sgn cadent
PA|scottish|spen ssen|sgn
PE|anglian cambridge|ukpn nged|cadent
PH|scottish|ssen|sgn
PL|southwest|nged|wwu
PO|portsmouth southern|ssen|sgn
PR|uu|enwl spen|cadent
RG|thames southeast southern|ssen|sgn
RH|ses southeast southern thames|ukpn ssen|sgn
RM|essexsuffolk thames anglian|ukpn|cadent
S|yorkshire severntrent|npg nged|cadent
SA|dcww|nged|wwu
SE|thames|ukpn|sgn
SG|affinity thames anglian cambridge|ukpn|cadent
SK|uu severntrent|enwl nged|cadent
SL|thames affinity southeast|ssen|cadent sgn
SM|ses thames|ukpn|sgn
SN|thames wessex|ssen nged|wwu sgn
SO|southern portsmouth|ssen|sgn
SP|wessex southern bournemouth|ssen|sgn
SR|northumbrian|npg|ngn
SS|essexsuffolk anglian|ukpn|cadent
ST|severntrent southstaffs uu|nged spen|cadent
SW|thames ses|ukpn|sgn cadent
SY|severntrent hafren dcww|spen nged|cadent wwu
TA|wessex southwest|nged ssen|wwu
TD|scottish northumbrian|spen npg|sgn ngn
TF|severntrent|nged spen|cadent
TN|southeast southern thames affinity ses|ukpn|sgn
TQ|southwest|nged|wwu
TR|southwest|nged|wwu
TS|northumbrian anglian yorkshire|npg|ngn
TW|thames affinity|ssen ukpn|cadent sgn
UB|affinity thames|ssen ukpn|cadent
W|thames affinity|ukpn ssen|cadent
WA|uu|spen enwl|cadent
WC|thames|ukpn|cadent
WD|affinity thames|ukpn|cadent
WF|yorkshire|npg|ngn
WN|uu|enwl spen|cadent
WR|severntrent|nged|cadent
WS|southstaffs severntrent|nged|cadent
WV|severntrent southstaffs|nged|cadent
YO|yorkshire|npg|ngn
ZE|scottish|ssen|`;
  const areas = {};
  table.trim().split('\n').forEach(l => {
    const [a, water, electric, gas] = l.split('|'), list = s => s.split(' ').filter(Boolean);
    areas[a] = { water: list(water), electric: list(electric), gas: list(gas) };
  });
  return { providers, areas };
});
