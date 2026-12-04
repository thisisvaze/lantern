// Fetch recent Costco warehouse receipts (full detail) from the costco.ca account API.
//
// Use: open a logged-in https://www.costco.ca/myaccount/ tab in a browser the agent can drive,
// wait for the orders page to load (it renews the login token, which expires about hourly), then
// evaluate this file's text in the page's main world (e.g. OpenCode Browse:
//   tools.browse.eval({ tab, world: "main", expression: <this file's text> }) ).
// It must run in the page's main world: the page patches fetch to add Costco's bot-check headers.
// Returns a JSON string: { fetchedAt, startDate, endDate, counts, receipts: [raw detail objects] }.
// Save `receipts` to a file and run: python3 -m engine costco merge <file>
(async () => {
  const DAYS = 35;
  const URL = "https://ecom-api.costco.com/ebusiness/order/v1/orders/graphql";
  const fmt = (d) =>
    `${d.getMonth() + 1}/${String(d.getDate()).padStart(2, "0")}/${d.getFullYear()}`;
  const endDate = fmt(new Date());
  const startDate = fmt(new Date(Date.now() - DAYS * 864e5));
  const idToken = localStorage.getItem("idToken");
  const clientID = localStorage.getItem("clientID");
  if (!idToken || !clientID) return JSON.stringify({ error: "not logged in (no idToken/clientID)" });
  const headers = {
    "content-type": "application/json-patch+json",
    "client-identifier": "481b1aec-aa3b-454b-b81b-48187e28f205",
    "costco-x-authorization": `Bearer ${idToken}`,
    "costco-x-wcs-clientid": clientID,
    "costco.env": "ecom",
    "costco.service": "restOrders",
  };
  const gql = async (query, variables) => {
    const res = await fetch(URL, { method: "POST", headers, body: JSON.stringify({ query, variables }) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
    if (j.errors) throw new Error(JSON.stringify(j.errors).slice(0, 300));
    return j.data.receiptsWithCounts;
  };

  const LIST = `query receiptsWithCounts($startDate: String!, $endDate: String!, $documentType: String!, $documentSubType: String!) {
    receiptsWithCounts(startDate: $startDate, endDate: $endDate, documentType: $documentType, documentSubType: $documentSubType) {
      inWarehouse gasStation carWash
      receipts { receiptType documentType transactionDateTime transactionBarcode total }
    }
  }`;
  const WAREHOUSE = `query receiptsWithCounts($barcode: String!, $documentType: String!) {
    receiptsWithCounts(barcode: $barcode, documentType: $documentType) {
      receipts {
        warehouseName receiptType documentType transactionDateTime transactionDate companyNumber
        warehouseNumber operatorNumber warehouseShortName registerNumber transactionNumber
        transactionType transactionBarcode total warehouseAddress1 warehouseCity warehouseState
        warehouseCountry warehousePostalCode totalItemCount subTotal taxes invoiceNumber
        sequenceNumber instantSavings membershipNumber
        itemArray {
          itemNumber itemDescription01 frenchItemDescription1 itemDescription02
          frenchItemDescription2 itemIdentifier itemDepartmentNumber unit amount taxFlag
          merchantID entryMethod transDepartmentNumber itemUnitPriceAmount
        }
        tenderArray {
          tenderTypeCode tenderSubTypeCode tenderDescription amountTender displayAccountNumber
          sequenceNumber tenderTypeName entryMethod tenderEntryMethodDescription walletType
        }
        subTaxes {
          aTaxPercent aTaxLegend aTaxAmount bTaxPercent bTaxLegend bTaxAmount cTaxPercent
          cTaxLegend cTaxAmount dTaxPercent dTaxLegend dTaxAmount uTaxLegend uTaxAmount uTaxableAmount
        }
      }
    }
  }`;
  const list = await gql(LIST, { startDate, endDate, documentType: "all", documentSubType: "all" });
  const receipts = [];
  const failed = [];
  for (const r of list.receipts || []) {
    // Gas station receipts are skipped: gas never gets price adjustments
    if (/gas|car wash/i.test(r.receiptType || "") || /fuel/i.test(r.documentType || "")) continue;
    try {
      const d = await gql(WAREHOUSE, { barcode: r.transactionBarcode, documentType: "warehouse" });
      receipts.push(...(d.receipts || []));
    } catch (e) {
      failed.push({ barcode: r.transactionBarcode, error: String(e).slice(0, 200) });
    }
  }
  return JSON.stringify({
    fetchedAt: new Date().toISOString(),
    startDate,
    endDate,
    counts: { inWarehouse: list.inWarehouse, gasStation: list.gasStation, listed: (list.receipts || []).length },
    failed,
    receipts,
  });
})()
