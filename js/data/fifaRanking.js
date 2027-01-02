// FIFA/Coca-Cola Men's World Ranking, official release of 25 November 2026
// (next release 31 March 2027), all 211 teams, best first. Names are written
// as Football Manager spells them (Turkey, Czech Republic, N. Ireland, Congo
// = DR Congo, Republic of Congo = Congo…) so they match the nation mapping.
// Update this list by hand when a new ranking comes out.

export const FIFA_RANKING_DATE = '2026-11-25';

export const FIFA_RANKING = [
  "Spain", "Argentina", "France", "England", "Portugal", "Brazil", "Morocco", "Belgium", "Netherlands", "Colombia",
  "Germany", "Switzerland", "Mexico", "Italy", "Croatia", "USA", "Japan", "Senegal", "Norway", "Uruguay",
  "Denmark", "Austria", "Iran", "Ecuador", "Canada", "Egypt", "Australia", "Ivory Coast", "Nigeria", "South Korea",
  "Paraguay", "Algeria", "Turkey", "Sweden", "Russia", "Ukraine", "Hungary", "Poland", "Congo", "Greece",
  "Wales", "Cameroon", "Mali", "Scotland", "Panama", "Serbia", "Slovakia", "South Africa", "Slovenia", "Venezuela",
  "Chile", "Peru", "Czech Republic", "Saudi Arabia", "Costa Rica", "Ireland", "Bosnia and Herzegovina", "Romania", "Burkina Faso", "Uzbekistan",
  "Qatar", "Iraq", "N. Ireland", "Tunisia", "Albania", "United Arab Emirates", "Jamaica", "Honduras", "Ghana", "Iceland",
  "Cape Verde", "Jordan", "North Macedonia", "Georgia", "Finland", "Israel", "Montenegro", "Kosovo", "Bolivia", "Guinea",
  "Curaçao", "Oman", "Angola", "New Zealand", "Benin", "Haiti", "Gabon", "Syria", "Uganda", "Thailand",
  "Zambia", "Palestine", "Bulgaria", "Belarus", "China", "Bahrain", "Guatemala", "Mozambique", "Vietnam", "Tajikistan",
  "El Salvador", "Kyrgyzstan", "Luxembourg", "Trinidad & Tobago", "Comoros", "Libya", "Gambia", "Equatorial Guinea", "Madagascar", "Armenia",
  "Lebanon", "Tanzania", "Togo", "Niger", "Kenya", "Indonesia", "Estonia", "Mauritania", "Kazakhstan", "Guinea-Bissau",
  "North Korea", "Sudan", "Faroe Islands", "Azerbaijan", "Rwanda", "Zimbabwe", "Cyprus", "Suriname", "Namibia", "Malawi",
  "Sierra Leone", "Nicaragua", "Malaysia", "Kuwait", "Philippines", "Dominican Republic", "Republic of Congo", "Burundi", "Botswana", "Guyana",
  "India", "Turkmenistan", "Liberia", "Ethiopia", "Latvia", "Lithuania", "Lesotho", "Yemen", "Singapore", "Central African Republic",
  "Solomon Islands", "Hong Kong", "Fiji", "St Kitts & Nevis", "Puerto Rico", "New Caledonia", "Moldova", "Tahiti", "Myanmar", "Vanuatu",
  "Malta", "Cuba", "St Lucia", "Antigua & Barbuda", "St Vincent", "Eswatini", "Papua New Guinea", "Grenada", "Afghanistan", "South Sudan",
  "Bermuda", "Maldives", "Andorra", "Barbados", "Montserrat", "Cambodia", "Chinese Taipei", "Nepal", "Mauritius", "Chad",
  "Belize", "Bangladesh", "Aruba", "Dominica", "Sri Lanka", "Eritrea", "Laos", "Cook Islands", "Samoa", "Mongolia",
  "American Samoa", "Bhutan", "Macau", "Sao Tome & Principe", "Djibouti", "Brunei", "Pakistan", "Tonga", "Somalia", "Gibraltar",
  "Cayman Islands", "Timor-Leste", "Guam", "Turks and Caicos Islands", "Seychelles", "U.S. Virgin Islands", "Liechtenstein", "Bahamas", "British Virgin Islands", "Anguilla",
  "San Marino",
];

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const RANK = new Map(FIFA_RANKING.map((n, i) => [norm(n), i + 1]));

/** A nation's FIFA rank (1 = best) by its FM name, or null when it isn't ranked. */
export const fifaRank = (name) => RANK.get(norm(name)) ?? null;
