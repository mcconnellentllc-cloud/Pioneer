/**
 * Update Community Fund Balances in Airtable Customers table.
 * Reads fund data from the embedded FUND_DATA constant (from the
 * 2026 Community Fund Sheet spreadsheet) and updates FundBalance,
 * FundHistory, and FundNote fields for each matching customer.
 *
 * Run via GitHub Actions or locally: node scripts/update-fund-balances.js
 * Requires env vars: AIRTABLE_TOKEN, AIRTABLE_BASE
 */

const AT_BASE = process.env.AIRTABLE_BASE || 'app1NuXlsl0KMFbxW';
const AT_TOKEN = process.env.AIRTABLE_TOKEN;
const AT_TABLE = 'Customers';
const AT_URL = `https://api.airtable.com/v0/${AT_BASE}/${encodeURIComponent(AT_TABLE)}`;

if (!AT_TOKEN) {
    console.error('AIRTABLE_TOKEN env var required');
    process.exit(1);
}

const FUND_DATA = {
  "Anderson Wheat Farms": {
    "balance": 763.6,
    "history": [
      { "season": "2021", "units": "922", "earned": "922" },
      { "season": "2022", "units": "1027", "earned": "1027" },
      { "season": "2023", "units": "797", "earned": "797" },
      { "season": "2024", "units": "491", "earned": "491" },
      { "season": "2025", "units": "380", "earned": "285" },
      { "season": "2026", "units": "411", "earned": "285" }
    ]
  },
  "Arrow Head": {
    "balance": 39,
    "history": [
      { "season": "2024", "units": "98", "earned": "0" },
      { "season": "2025", "units": "52", "earned": "39" },
      { "season": "2026", "units": "200", "earned": "39" }
    ]
  },
  "Bamford Farms": {
    "balance": 3422.19,
    "history": [
      { "season": "2021", "units": "457", "earned": "685.50" },
      { "season": "2022", "units": "450", "earned": "675" },
      { "season": "2023", "units": "370", "earned": "555" },
      { "season": "2024", "units": "239", "earned": "358.50" },
      { "season": "2025", "units": "353", "earned": "353" },
      { "season": "2026", "units": "321", "earned": "321" }
    ]
  },
  "Boerner Farms": {
    "balance": 1336.5,
    "history": [
      { "season": "2021", "units": "166", "earned": "166" },
      { "season": "2022", "units": "161", "earned": "161" },
      { "season": "2023", "units": "111", "earned": "111" },
      { "season": "2024", "units": "105", "earned": "105" },
      { "season": "2025", "units": "107", "earned": "80.25" },
      { "season": "2026", "units": "76", "earned": "76" }
    ]
  },
  "Boerner Inc.": {
    "balance": 4387.08,
    "history": [
      { "season": "2021", "units": "420", "earned": "630" },
      { "season": "2022", "units": "404", "earned": "606" },
      { "season": "2023", "units": "439", "earned": "658.50" },
      { "season": "2024", "units": "445", "earned": "667.50" },
      { "season": "2025", "units": "469", "earned": "703.50" },
      { "season": "2026", "units": "353", "earned": "529.50" }
    ]
  },
  "Burton Operation": {
    "balance": 0,
    "history": [
      { "season": "2021", "units": "46", "earned": "69" },
      { "season": "2022", "units": "26", "earned": "39" },
      { "season": "2023", "units": "58", "earned": "87" },
      { "season": "2024", "units": "52", "earned": "78" },
      { "season": "2025", "units": "58", "earned": "87" },
      { "season": "2026", "units": "16", "earned": "24" }
    ]
  },
  "Carlson's": {
    "balance": 4577,
    "history": [
      { "season": "2021", "units": "817", "earned": "1225.50" },
      { "season": "2022", "units": "837", "earned": "1255.50" },
      { "season": "2023", "units": "790", "earned": "1185" },
      { "season": "2024", "units": "750", "earned": "1125" },
      { "season": "2025", "units": "722", "earned": "541.50" },
      { "season": "2026", "units": "500", "earned": "500" }
    ]
  },
  "Keith Chapman": {
    "balance": 145,
    "history": [
      { "season": "2021", "units": "139", "earned": "139" },
      { "season": "2022", "units": "145", "earned": "145" },
      { "season": "2023", "units": "136", "earned": "136" },
      { "season": "2024", "units": "144", "earned": "144" },
      { "season": "2025", "units": "140", "earned": "105" },
      { "season": "2026", "units": "142", "earned": "142" }
    ]
  },
  "Dave Crossland": {
    "balance": 3063.15,
    "history": [
      { "season": "2021", "units": "462", "earned": "693" },
      { "season": "2022", "units": "441", "earned": "661.50" },
      { "season": "2023", "units": "329", "earned": "493.50" },
      { "season": "2024", "units": "354", "earned": "531" },
      { "season": "2025", "units": "225", "earned": "168.75" },
      { "season": "2026", "units": "148", "earned": "148" }
    ]
  },
  "Dickinson Farm": {
    "balance": 0,
    "history": [
      { "season": "2021", "units": "25", "earned": "25" },
      { "season": "2022", "units": "90", "earned": "90" },
      { "season": "2023", "units": "50", "earned": "50" },
      { "season": "2024", "units": "50", "earned": "50" },
      { "season": "2025", "units": "26", "earned": "19.50" },
      { "season": "2026", "units": "28", "earned": "28" }
    ]
  },
  "Dale Chaney": {
    "balance": 700,
    "history": [
      { "season": "2025", "units": "150", "earned": "225" },
      { "season": "2026", "units": "150", "earned": "225" }
    ]
  },
  "Double A Farms": {
    "balance": 255,
    "history": [
      { "season": "2022", "units": "27", "earned": "40.50" },
      { "season": "2024", "units": "100", "earned": "150" },
      { "season": "2025", "units": "100", "earned": "150" },
      { "season": "2026", "units": "70", "earned": "105" }
    ]
  },
  "Ensminger Farms": {
    "balance": 85.5,
    "history": [
      { "season": "2025", "units": "43", "earned": "64.50" },
      { "season": "2026", "units": "14", "earned": "21" }
    ]
  },
  "Firme -- DH & Son/Sage Ridge": {
    "balance": 1888,
    "history": [
      { "season": "2021", "units": "109", "earned": "163.50" },
      { "season": "2022", "units": "87", "earned": "130.50" },
      { "season": "2023", "units": "131", "earned": "196.50" },
      { "season": "2024", "units": "104", "earned": "156" },
      { "season": "2025", "units": "108", "earned": "81" },
      { "season": "2026", "units": "69", "earned": "69" }
    ]
  },
  "Firme -- 7 Road/Wild Horse Creek": {
    "balance": 2986,
    "history": [
      { "season": "2021", "units": "203", "earned": "304.50" },
      { "season": "2022", "units": "212", "earned": "318" },
      { "season": "2023", "units": "190", "earned": "285" },
      { "season": "2024", "units": "200", "earned": "300" },
      { "season": "2025", "units": "228", "earned": "226.50" },
      { "season": "2026", "units": "188", "earned": "282" }
    ]
  },
  "Goddards": {
    "balance": 4157.15,
    "history": [
      { "season": "2021", "units": "180", "earned": "270" },
      { "season": "2022", "units": "149", "earned": "223.50" },
      { "season": "2023", "units": "142", "earned": "213" },
      { "season": "2024", "units": "140", "earned": "210" },
      { "season": "2025", "units": "157", "earned": "117.75" },
      { "season": "2026", "units": "160", "earned": "160" }
    ]
  },
  "HBF Inc.": {
    "balance": 8277.63,
    "history": [
      { "season": "2021", "units": "738", "earned": "1107" },
      { "season": "2022", "units": "638", "earned": "957" },
      { "season": "2023", "units": "770", "earned": "1155" },
      { "season": "2024", "units": "829", "earned": "1243.50" },
      { "season": "2025", "units": "762", "earned": "1143" },
      { "season": "2026", "units": "828", "earned": "1242" }
    ]
  },
  "Rod Ham": {
    "balance": 0,
    "history": [
      { "season": "2021", "units": "30", "earned": "45" },
      { "season": "2023", "units": "30", "earned": "45" },
      { "season": "2025", "units": "30", "earned": "22.50" }
    ]
  },
  "Hethcote": {
    "balance": 1267.5,
    "history": [
      { "season": "2021", "units": "130", "earned": "195" },
      { "season": "2022", "units": "140", "earned": "210" },
      { "season": "2023", "units": "126", "earned": "189" },
      { "season": "2024", "units": "135", "earned": "202.50" },
      { "season": "2025", "units": "366", "earned": "549" },
      { "season": "2026", "units": "479", "earned": "718.50" }
    ]
  },
  "Hofmeister": {
    "balance": 4228.75,
    "history": [
      { "season": "2021", "units": "265", "earned": "265" },
      { "season": "2022", "units": "331", "earned": "331" },
      { "season": "2023", "units": "253", "earned": "253" },
      { "season": "2024", "units": "303", "earned": "303" },
      { "season": "2025", "units": "388", "earned": "291" },
      { "season": "2026", "units": "311", "earned": "311" }
    ]
  },
  "Jenik": {
    "balance": 2263.9,
    "history": [
      { "season": "2021", "units": "278", "earned": "417" },
      { "season": "2022", "units": "100", "earned": "150" },
      { "season": "2023", "units": "100", "earned": "150" },
      { "season": "2024", "units": "50", "earned": "75" },
      { "season": "2025", "units": "100", "earned": "150" }
    ]
  },
  "Krogmeier Farms": {
    "balance": 100,
    "history": [
      { "season": "2021", "units": "100", "earned": "150" },
      { "season": "2022", "units": "50", "earned": "75" },
      { "season": "2024", "units": "100", "earned": "150" },
      { "season": "2025", "units": "100", "earned": "75" },
      { "season": "2026", "units": "100", "earned": "100" }
    ]
  },
  "Mark Kross": {
    "balance": 0,
    "history": [
      { "season": "2023", "units": "806", "earned": "806" },
      { "season": "2024", "units": "774", "earned": "774" },
      { "season": "2025", "units": "739", "earned": "554.25" },
      { "season": "2026", "units": "510", "earned": "510" }
    ]
  },
  "Kurtzers LLC": {
    "balance": 4561,
    "history": [
      { "season": "2021", "units": "450", "earned": "675" },
      { "season": "2022", "units": "532", "earned": "798" },
      { "season": "2023", "units": "515", "earned": "772.50" },
      { "season": "2024", "units": "250", "earned": "375" },
      { "season": "2025", "units": "266", "earned": "199.50" },
      { "season": "2026", "units": "274", "earned": "274" }
    ]
  },
  "Larson Farms": {
    "balance": 988.25,
    "history": [
      { "season": "2021", "units": "639", "earned": "639" },
      { "season": "2022", "units": "688", "earned": "688" },
      { "season": "2023", "units": "700", "earned": "700" },
      { "season": "2024", "units": "611", "earned": "611" },
      { "season": "2025", "units": "471", "earned": "353.25" },
      { "season": "2026", "units": "635", "earned": "635" }
    ]
  },
  "Majesta Farms": {
    "balance": 1549,
    "history": [
      { "season": "2021", "units": "701", "earned": "1051.50" },
      { "season": "2022", "units": "830", "earned": "1245" },
      { "season": "2023", "units": "848", "earned": "1272" },
      { "season": "2024", "units": "877", "earned": "1315.50" },
      { "season": "2025", "units": "840", "earned": "630" },
      { "season": "2026", "units": "919", "earned": "919" }
    ]
  },
  "McConnell Enterprises LLC": {
    "balance": 5822.7,
    "history": [
      { "season": "2021", "units": "281", "earned": "421.50" },
      { "season": "2022", "units": "204", "earned": "306" },
      { "season": "2023", "units": "448", "earned": "672" },
      { "season": "2024", "units": "214", "earned": "321" },
      { "season": "2025", "units": "279", "earned": "418.50" },
      { "season": "2026", "units": "557", "earned": "835.50" }
    ]
  },
  "Mike McKinley": {
    "balance": 1777.5,
    "history": [
      { "season": "2021", "units": "312", "earned": "312" },
      { "season": "2022", "units": "341", "earned": "341" },
      { "season": "2023", "units": "288", "earned": "288" },
      { "season": "2024", "units": "644", "earned": "644" },
      { "season": "2025", "units": "626", "earned": "939" },
      { "season": "2026", "units": "559", "earned": "838.50" }
    ]
  },
  "On The Brink": {
    "balance": 75,
    "history": [
      { "season": "2021", "units": "57", "earned": "85.50" },
      { "season": "2022", "units": "50", "earned": "75" },
      { "season": "2023", "units": "50", "earned": "75" },
      { "season": "2024", "units": "60", "earned": "90" },
      { "season": "2026", "units": "50", "earned": "75" }
    ]
  },
  "George Rober": {
    "balance": 0,
    "history": [
      { "season": "2021", "units": "19", "earned": "28.50" },
      { "season": "2022", "units": "19", "earned": "28.50" },
      { "season": "2023", "units": "20", "earned": "30" },
      { "season": "2024", "units": "39", "earned": "58.50" },
      { "season": "2025", "units": "38", "earned": "57" }
    ]
  },
  "Dustin Seger": {
    "balance": 51,
    "history": [
      { "season": "2025", "units": "34", "earned": "51" }
    ]
  },
  "Leland Seger": {
    "balance": 148.4,
    "history": [
      { "season": "2021", "units": "76", "earned": "114" },
      { "season": "2022", "units": "59", "earned": "88.50" },
      { "season": "2023", "units": "48", "earned": "72" },
      { "season": "2024", "units": "85", "earned": "127.50" },
      { "season": "2025", "units": "36", "earned": "54" },
      { "season": "2026", "units": "50", "earned": "0" }
    ]
  },
  "Lynn Seger": {
    "balance": 160.5,
    "history": [
      { "season": "2021", "units": "103", "earned": "154.50" },
      { "season": "2022", "units": "73", "earned": "109.50" },
      { "season": "2023", "units": "126", "earned": "189" },
      { "season": "2024", "units": "83", "earned": "124.50" },
      { "season": "2025", "units": "107", "earned": "160.50" },
      { "season": "2026", "units": "100", "earned": "0" }
    ]
  },
  "Starkebaum Farms": {
    "balance": 930.7,
    "history": [
      { "season": "2021", "units": "66", "earned": "66" },
      { "season": "2022", "units": "108", "earned": "108" },
      { "season": "2023", "units": "108", "earned": "108" },
      { "season": "2024", "units": "100", "earned": "100" },
      { "season": "2025", "units": "74", "earned": "55.50" },
      { "season": "2026", "units": "150", "earned": "150" }
    ]
  },
  "David Toyne": {
    "balance": 0,
    "history": [
      { "season": "2021", "units": "52", "earned": "78" },
      { "season": "2022", "units": "60", "earned": "90" },
      { "season": "2023", "units": "56", "earned": "84" },
      { "season": "2024", "units": "65", "earned": "97.50" },
      { "season": "2025", "units": "63", "earned": "94.50" },
      { "season": "2026", "units": "58", "earned": "87" }
    ]
  },
  "Jan Toyne": {
    "balance": 34.5,
    "history": [
      { "season": "2025", "units": "11", "earned": "16.50" },
      { "season": "2026", "units": "12", "earned": "18" }
    ]
  },
  "Jeff Michael": {
    "balance": 1582,
    "history": [
      { "season": "2021", "units": "444", "earned": "670" },
      { "season": "2022", "units": "440", "earned": "660" },
      { "season": "2023", "units": "485", "earned": "727.50" },
      { "season": "2024", "units": "430", "earned": "645" },
      { "season": "2025", "units": "331", "earned": "496.50" },
      { "season": "2026", "units": "450", "earned": "675" }
    ]
  },
  "Vandbark Bros": {
    "balance": 165,
    "history": [
      { "season": "2021", "units": "32", "earned": "48" },
      { "season": "2022", "units": "115", "earned": "172.50" },
      { "season": "2023", "units": "80", "earned": "120" },
      { "season": "2024", "units": "90", "earned": "135" },
      { "season": "2025", "units": "94", "earned": "141" },
      { "season": "2026", "units": "110", "earned": "165" }
    ]
  },
  "Mike Vandenbark": {
    "balance": 552,
    "history": [
      { "season": "2021", "units": "46", "earned": "69" },
      { "season": "2022", "units": "15", "earned": "22.50" },
      { "season": "2023", "units": "16", "earned": "24" },
      { "season": "2024", "units": "46", "earned": "69" },
      { "season": "2025", "units": "50", "earned": "75" },
      { "season": "2026", "units": "50", "earned": "75" }
    ]
  },
  "Bob Vandenbark": {
    "balance": 30,
    "history": [
      { "season": "2021", "units": "17", "earned": "25.50" },
      { "season": "2022", "units": "36", "earned": "54" },
      { "season": "2023", "units": "20", "earned": "30" },
      { "season": "2024", "units": "13", "earned": "19.50" },
      { "season": "2025", "units": "16", "earned": "24" },
      { "season": "2026", "units": "20", "earned": "30" }
    ]
  },
  "Bo Vandenbark": {
    "balance": 55.5,
    "history": [
      { "season": "2022", "units": "30", "earned": "45" },
      { "season": "2024", "units": "12", "earned": "18" },
      { "season": "2025", "units": "25", "earned": "37.50" },
      { "season": "2026", "units": "12", "earned": "18" }
    ]
  },
  "Gary Vandenbark": {
    "balance": 617,
    "history": [
      { "season": "2021", "units": "48", "earned": "72" },
      { "season": "2022", "units": "55", "earned": "82.50" },
      { "season": "2023", "units": "46", "earned": "69" },
      { "season": "2024", "units": "83", "earned": "124.50" },
      { "season": "2025", "units": "60", "earned": "90" },
      { "season": "2026", "units": "76", "earned": "114" }
    ]
  },
  "Jim Vandenbark": {
    "balance": 0,
    "history": [
      { "season": "2021", "units": "58", "earned": "87" },
      { "season": "2022", "units": "34", "earned": "51" },
      { "season": "2023", "units": "35", "earned": "52.50" },
      { "season": "2025", "units": "26", "earned": "39" },
      { "season": "2026", "units": "30", "earned": "45" }
    ]
  },
  "Kenny Vandenbark": {
    "balance": 0,
    "history": [
      { "season": "2021", "units": "49", "earned": "73.50" },
      { "season": "2022", "units": "23", "earned": "34.50" },
      { "season": "2024", "units": "88", "earned": "132" },
      { "season": "2025", "units": "34", "earned": "51" }
    ]
  },
  "Gary Wernsman": {
    "balance": 4871.4,
    "history": [
      { "season": "2021", "units": "323", "earned": "484.50" },
      { "season": "2022", "units": "292", "earned": "438" },
      { "season": "2023", "units": "312", "earned": "468" },
      { "season": "2024", "units": "288", "earned": "432" },
      { "season": "2025", "units": "293", "earned": "439.50" },
      { "season": "2026", "units": "295", "earned": "442.50" }
    ]
  },
  "Will Kurtzer": {
    "balance": 97,
    "history": [
      { "season": "2021", "units": "48", "earned": "48" },
      { "season": "2022", "units": "35", "earned": "35" },
      { "season": "2023", "units": "78", "earned": "78" },
      { "season": "2024", "units": "129", "earned": "129" },
      { "season": "2025", "units": "93", "earned": "69.75" },
      { "season": "2026", "units": "97", "earned": "97" }
    ]
  },
};

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function airtableFetch(pathOrUrl, opts) {
    const url = pathOrUrl.startsWith('http') ? pathOrUrl : AT_URL + pathOrUrl;
    const res = await fetch(url, {
        ...opts,
        headers: {
            'Authorization': `Bearer ${AT_TOKEN}`,
            'Content-Type': 'application/json',
            ...(opts?.headers || {})
        }
    });
    if (!res.ok) {
        const text = await res.text();
        throw new Error(`Airtable ${res.status}: ${text}`);
    }
    return res.json();
}

async function getExistingCustomers() {
    const customers = new Map();
    let offset = null;
    do {
        const params = new URLSearchParams({ pageSize: '100' });
        if (offset) params.set('offset', offset);
        const data = await airtableFetch(`?${params}`);
        for (const r of (data.records || [])) {
            customers.set(r.fields.Name, { id: r.id, fields: r.fields });
        }
        offset = data.offset || null;
    } while (offset);
    return customers;
}

function normalize(name) {
    if (!name) return '';
    return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

async function main() {
    console.log('=== Community Fund Balance Update ===');
    console.log(`${new Date().toISOString()}\n`);
    console.log(`Fund entries: ${Object.keys(FUND_DATA).length}`);

    console.log('\nFetching existing customers from Airtable...');
    const existing = await getExistingCustomers();
    console.log(`  ${existing.size} customers in Airtable\n`);

    // Build normalized lookup for fuzzy matching
    const normalizedLookup = new Map();
    for (const [name, data] of existing) {
        if (!name) continue;
        normalizedLookup.set(normalize(name), { name, ...data });
    }

    const toUpdate = [];
    const unmatched = [];
    const created = [];

    for (const [fundName, fundData] of Object.entries(FUND_DATA)) {
        // Try exact match first
        let match = existing.get(fundName);

        // Try normalized match
        if (!match) {
            const norm = normalizedLookup.get(normalize(fundName));
            if (norm) {
                match = { id: norm.id, fields: norm.fields };
                console.log(`  Fuzzy match: "${fundName}" → "${norm.name}"`);
            }
        }

        if (match) {
            toUpdate.push({
                id: match.id,
                fields: {
                    FundBalance: fundData.balance,
                    FundHistory: JSON.stringify(fundData.history),
                    FundNote: 'Grow with M.E. Fund — updated Dec 2026'
                }
            });
        } else {
            unmatched.push(fundName);
            // Create new customer record for unmatched fund entries
            created.push({
                fields: {
                    Name: fundName,
                    FundBalance: fundData.balance,
                    FundHistory: JSON.stringify(fundData.history),
                    FundNote: 'Grow with M.E. Fund — updated Dec 2026',
                    Status: 'Active'
                }
            });
        }
    }

    console.log(`\nMatched: ${toUpdate.length}`);
    console.log(`Unmatched (will create): ${unmatched.length}`);
    if (unmatched.length > 0) {
        console.log('  Unmatched names:');
        for (const name of unmatched) {
            console.log(`    - ${name} ($${FUND_DATA[name].balance})`);
        }
    }

    // Batch update existing records
    if (toUpdate.length > 0) {
        console.log(`\nUpdating ${toUpdate.length} customers...`);
        for (let i = 0; i < toUpdate.length; i += 10) {
            const batch = toUpdate.slice(i, i + 10);
            await airtableFetch('', {
                method: 'PATCH',
                body: JSON.stringify({ records: batch })
            });
            console.log(`  Batch ${Math.floor(i/10) + 1}: ${batch.length} updated`);
            if (i + 10 < toUpdate.length) await sleep(250);
        }
    }

    // Create new customer records for unmatched
    if (created.length > 0) {
        console.log(`\nCreating ${created.length} new customer records...`);
        for (let i = 0; i < created.length; i += 10) {
            const batch = created.slice(i, i + 10);
            await airtableFetch('', {
                method: 'POST',
                body: JSON.stringify({ records: batch })
            });
            console.log(`  Batch ${Math.floor(i/10) + 1}: ${batch.length} created`);
            if (i + 10 < created.length) await sleep(250);
        }
    }

    // Zero out balances for anyone NOT in FUND_DATA who has a non-zero balance
    const fundNames = new Set(Object.keys(FUND_DATA).map(n => normalize(n)));
    const toZero = [];
    for (const [name, data] of existing) {
        if (!name) continue;
        const bal = parseFloat(data.fields.FundBalance) || 0;
        if (bal === 0) continue;
        if (fundNames.has(normalize(name))) continue;
        toZero.push({ id: data.id, fields: { FundBalance: 0, FundNote: 'Balance zeroed — not on current fund roster' } });
        console.log(`  Zero out: ${name} (was $${bal.toFixed(2)})`);
    }
    if (toZero.length > 0) {
        console.log(`\nZeroing ${toZero.length} customers not on current roster...`);
        for (let i = 0; i < toZero.length; i += 10) {
            const batch = toZero.slice(i, i + 10);
            await airtableFetch('', { method: 'PATCH', body: JSON.stringify({ records: batch }) });
            console.log(`  Batch ${Math.floor(i/10) + 1}: ${batch.length} zeroed`);
            if (i + 10 < toZero.length) await sleep(250);
        }
    }

    // Summary
    const totalFund = Object.values(FUND_DATA).reduce((s, d) => s + d.balance, 0);
    console.log(`\n=== Summary ===`);
    console.log(`Updated: ${toUpdate.length} customers`);
    console.log(`Created: ${created.length} customers`);
    console.log(`Zeroed:  ${toZero.length} customers`);
    console.log(`Total fund distributed: $${totalFund.toLocaleString('en-US', { minimumFractionDigits: 2 })}`);
    console.log('\nDone!');
}

main().catch(err => {
    console.error('Fatal error:', err);
    process.exit(1);
});
