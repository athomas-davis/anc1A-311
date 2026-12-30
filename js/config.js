/* ANC 1A 311 Dashboard: settings you may need to change.
 * Everything here is plain data. No other file needs editing for a new term,
 * a different scoring rule, or a new request type. */
(function (root) {
  var cfg = {
    // ---- data source ----
    base: 'https://maps2.dcgis.dc.gov/dcgis/rest/services/DCGIS_DATA',
    smdLayer: 55,              // "Single Member District - 2023"; changes at the next redistricting
    ancPrefix: '1A',
    // One 311 layer per year. Years not listed here are looked up on DC's server by name.
    yearLayers: { 2024: 16, 2025: 18, 2026: 21, 2027: 22 },
    rollingDays: 365,          // the map and list always show this many days, across year-end
    concurrency: 4,            // pages requested at once
    backupMs: 3500,            // no answer after this long: send the same request again
    timeoutMs: 15000,          // give up on any one request after this long
    tries: 5,

    // Daily saved copy made by daily-snapshot.yml. If the file is
    // missing or old, the dashboard simply loads straight from DC. Set to '' to turn off.
    snapshotUrl: 'https://raw.githubusercontent.com/athomas-davis/anc1A-311/data/snapshot.json',
    snapshotMaxAgeHours: 48,

    // ---- scoring judgment calls ----
    // Closing one of these within an hour is normal, so it is not flagged as "too soon".
    // Text is matched against the start of the request type.
    fastCloseOk: [
      'Parking Enforcement', 'Residential Parking Permit Violation',
      'Out of State Parking Violation', 'Dockless Vehicle Parking Complaint',
      'Emergency No-Parking Verification', 'DC Government Information',
      'DOEE - LIHEAP', 'Traffic Safety Input', 'DC How Am I Driving', 'DMV',
      'Recycling- Information Request', 'Residential Snow', 'Signed Street Sweeping'
    ],
    tooSoonMinutes: 60,

    // Only these count toward "Problem stayed fixed". A second request of the same type at the
    // same address within 30 days means the fix did not hold. Parking and pickup
    // requests are left out because a repeat is usually a new event.
    durabilityTypes: [
      'DC Health Rodent', 'Rodent Inspection', 'Illegal Dumping', 'Graffiti Removal',
      'Pothole', 'Roadway Repair', 'Roadway Signs', 'Roadway Markings', 'Sidewalk Repair',
      'Alley Repair', 'Alley Cleaning', 'Street Cleaning', 'Streetlight Repair',
      'Traffic Lights', 'Trash Collection - Missed', 'Recycling Collection - Missed',
      'Missed Curbside Compost', 'Public Space Litter Can', 'Trash Cart Repair',
      'Recycling Cart - Repair', 'Supercan - Repair', 'Grass and Weeds',
      'DGS - Playground Repair', 'DGS - Overflowing', 'OCTFME - Down Cable'
    ],
    // Which set of rules in engine.js to use: current, outcomes, services or strict.
    scheme: 'services',
    agencyMinRequests: 30,     // an agency needs this many requests in the year to get a grade

    // Grades cover the calendar year to date and are then moved up or down by how much
    // the score changed from the same dates a year earlier.
    changeWeight: 0.5,         // half of the change is added or taken away (0 turns this off)
    // A second score under each grade, for requests opened in this many days. Same rules, compared
    // with the same days last year. It never changes the year's grade.
    recentDays: 90,
    recentMinRequests: 30,
    changeCap: 10,             // but never more than this many points
    // Until this month, grades show the full year just ended, because a new year
    // has too little in it to grade. 2 = February.
    newYearGradesStart: 2,

    // Plain names for the agency codes in DC's data.
    agencyNames: {
      DPW: 'Public Works', DDOT: 'Transportation', DOH: 'Health', OUC: '311 and 911 Call Center', DMV: 'Motor Vehicles',
      DOB: 'Buildings', DOEE: 'Energy and Environment', DGS: 'General Services', 'Serve DC': 'Serve DC',
      ORM: 'Risk Management', FEMS: 'Fire and EMS', DFHV: 'For-Hire Vehicles', 'DC Water': 'DC Water',
      OCTFME: 'Cable TV, Film, Music and Entertainment', 'Not listed': 'Agency not listed'
    },
    // Not shown under "By agency" and not counted in district grades. Their requests still
    // appear on the map, in the list and in the trends.
    reportCardHide: ['OUC', 'DMV', 'Not listed', 'DOEE', 'DC Water', 'ORM', 'Serve DC', 'FEMS', 'OCTFME', 'DFHV'],
    nearbyMeters: 250,

    // ---- commissioners ----
    // The latest term that has started is used automatically. Leave role blank until
    // officers are elected. The 1A0N@anc.dc.gov address follows the seat, not the person.
    terms: [
      { label: '2025–2027', starts: '2025-01-02T12:00:00-05:00', seats: {
        '1A01': { name: 'Jaspal Bhatia', role: 'Treasurer', phone: '(202) 656-5202' },
        '1A02': { name: 'Dieter Lehmann Morales', role: 'Vice Chair', phone: '(202) 780-7198' },
        '1A03': { vacant: 'until noon on January 2' },
        '1A04': { name: 'Jeremy Sherman', role: 'Chairperson', phone: '(443) 218-2298' },
        '1A05': { name: 'Christine Miller', phone: '(202) 573-8579' },
        '1A06': { name: 'Anthony Thomas-Davis', phone: '(202) 855-8550' },
        '1A07': { name: 'Shane McCarthy', phone: '(203) 300-2178' },
        '1A08': { name: 'Shira Davidson', phone: '(202) 695-7921' },
        '1A09': { name: 'Daniella Kelley' },
        '1A10': { name: 'Billy Easley II', phone: '(202) 643-4150' }
      } },
      // Winners as listed by openanc.org. Confirm against dcboe.org before relying on it,
      // and add officer roles and the new members' phone numbers in January.
      { label: '2027–2029', starts: '2027-01-02T12:00:00-05:00', seats: {
        '1A01': { name: 'Jaspal Bhatia', phone: '(202) 656-5202' },
        '1A02': { name: 'Alex Shapero' },
        '1A03': { name: 'Joseph Schmitt' },
        '1A04': { name: 'Jeremy Sherman', phone: '(443) 218-2298' },
        '1A05': { name: 'Christine Miller', phone: '(202) 573-8579' },
        '1A06': { name: 'Anthony Thomas-Davis', phone: '(202) 855-8550' },
        '1A07': { name: 'Shane McCarthy', phone: '(203) 300-2178' },
        '1A08': { name: 'Shira Davidson', phone: '(202) 695-7921' },
        '1A09': { name: 'Daniella Kelley' },
        '1A10': { name: 'Vida Rangel' }
      } }
    ]
  };
  cfg.termFor = function (date) {
    var t = +date;
    return cfg.terms.filter(function (x) { return +new Date(x.starts) <= t; }).pop() || cfg.terms[0];
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = cfg; else root.CH311_CONFIG = cfg;
})(typeof window !== 'undefined' ? window : globalThis);
