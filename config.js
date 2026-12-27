window.qprVersion = "my64k2hu";
// Settings of the web version. Nothing here is secret: the tenant and application IDs only say
// which Microsoft Entra app the sign-in belongs to.
'use strict';
window.qprConfig = {
  tenant: 'e563573f-ce84-43f7-9c0a-df7c8a4482cd',
  client: '94c9c473-fc47-4273-b66b-6d97092ee5c0',
  scope: 'offline_access User.Read Mail.ReadWrite Files.ReadWrite.All Calendars.Read',
  // Sign-in domain, so Microsoft offers the work account and not a personal one.
  domain: 'qapm.com',
  // The person whose OneDrive holds the year folders ("26000 (2026)\Prospects").
  owner: 'joel.saunders@qapm.com',
  // The document library of the "Quorum Dashboard" SharePoint site, where timesheets are kept.
  dataDrive: 'b!nTQKBYtN7kqgy92KqS6Uol32SKJvScVAkVdcjedIpRlj1xtIk37MSLW2k7riHiC_',
  // Address of the function that asks Claude for timesheet suggestions (see functions/). The Claude
  // key is kept there, never here. Empty: the page still suggests projects, without hours or notes.
  scanUrl: 'https://quorum-dashboard-fn.azurewebsites.net/api/scan',
  // The same function app: Claude searches the web for a new enquiry's exact site address (New PR).
  addressUrl: 'https://quorum-dashboard-fn.azurewebsites.net/api/address',
  // The same function app: Claude reads the enquiry emails and says who the client is (New PR). Empty, or
  // not answering: the client comes from the sender's address only.
  enquiryUrl: 'https://quorum-dashboard-fn.azurewebsites.net/api/enquiry',
  // The same function app: the link that shows the Usage page's figures to people outside Quorum.
  shareUrl: 'https://quorum-dashboard-fn.azurewebsites.net/api/share',
  // The same function app: Claude reads the marks made on a plan in the design view. Empty, or not
  // answering: the page reads the plain marks itself (lines, crosses, arrows, typed sizes).
  markupUrl: 'https://quorum-dashboard-fn.azurewebsites.net/api/markup'
};
