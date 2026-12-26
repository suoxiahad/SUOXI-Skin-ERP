/**
 * Bangladesh administrative locations (English names only)
 * Source: https://github.com/ifahimreza/bangladesh-geojson
 * - Districts: 64
 * - Upazilas: 494
 * - Dhaka City areas: 142 (North: 50, South: 92)
 */

export const DEFAULT_BD_DISTRICT = 'Dhaka';

export const BD_DISTRICTS: readonly string[] = [
  "Bagerhat",
  "Bandarban",
  "Barguna",
  "Barishal",
  "Bhola",
  "Bogura",
  "Brahmanbaria",
  "Chandpur",
  "Chattogram",
  "Chuadanga",
  "Cox's Bazar",
  "Cumilla",
  "Dhaka",
  "Dinajpur",
  "Faridpur",
  "Feni",
  "Gaibandha",
  "Gazipur",
  "Gopalganj",
  "Habiganj",
  "Jamalpur",
  "Jashore",
  "Jhalokati",
  "Jhenaidah",
  "Joypurhat",
  "Khagrachari",
  "Khulna",
  "Kishoreganj",
  "Kurigram",
  "Kushtia",
  "Lakshmipur",
  "Lalmonirhat",
  "Madaripur",
  "Magura",
  "Manikganj",
  "Maulvibazar",
  "Meherpur",
  "Munshiganj",
  "Mymensingh",
  "Naogaon",
  "Narail",
  "Narayanganj",
  "Narsingdi",
  "Natore",
  "Nawabganj",
  "Netrokona",
  "Nilphamari",
  "Noakhali",
  "Pabna",
  "Panchagarh",
  "Patuakhali",
  "Pirojpur",
  "Rajbari",
  "Rajshahi",
  "Rangamati",
  "Rangpur",
  "Satkhira",
  "Shariatpur",
  "Sherpur",
  "Sirajgonj",
  "Sunamganj",
  "Sylhet",
  "Tangail",
  "Thakurgaon"
];

export const BD_UPAZILAS_BY_DISTRICT: Readonly<Record<string, readonly string[]>> = {
  "Bagerhat": [
    "Bagerhat Sadar",
    "Chitalmari",
    "Fakirhat",
    "Kachua",
    "Mollahat",
    "Mongla",
    "Morrelganj",
    "Rampal",
    "Sarankhola"
  ],
  "Bandarban": [
    "Ali kadam",
    "Bandarban Sadar",
    "Lama",
    "Naikhongchhari",
    "Rowangchhari",
    "Ruma",
    "Thanchi"
  ],
  "Barguna": [
    "Amtali",
    "Bamna",
    "Barguna Sadar",
    "Betagi",
    "Patharghata",
    "Taltali"
  ],
  "Barishal": [
    "Agailjhara",
    "Babuganj",
    "Bakerganj",
    "Banaripara",
    "Barisal Sadar",
    "Gaurnadi",
    "Hizla",
    "Mehendiganj",
    "Muladi",
    "Wazirpur"
  ],
  "Bhola": [
    "Bhola Sadar",
    "Burhanuddin",
    "Char Fasson",
    "Daulatkhan",
    "Lalmohan",
    "Manpura",
    "Tazumuddin"
  ],
  "Bogura": [
    "Adamdighi",
    "Bogra Sadar",
    "Dhunat",
    "Dhupchanchia",
    "Gabtali",
    "Kahaloo",
    "Nandigram",
    "Sahajanpur",
    "Sariakandi",
    "Sherpur",
    "Shibganj",
    "Sonatala"
  ],
  "Brahmanbaria": [
    "Akhaura",
    "Ashuganj",
    "Bancharampur",
    "Bijoynagar",
    "Brahmanbaria Sadar",
    "Kasba",
    "Nabinagar",
    "Nasirnagar",
    "Sarail",
    "Shahbazpur Town"
  ],
  "Chandpur": [
    "Chandpur Sadar",
    "Faridganj",
    "Haimchar",
    "Haziganj",
    "Kachua",
    "Matlab Dakkhin",
    "Matlab Uttar",
    "Shahrasti"
  ],
  "Chattogram": [
    "Anwara",
    "Banshkhali",
    "Boalkhali",
    "Chandanaish",
    "Fatikchhari",
    "Hathazari",
    "Lohagara",
    "Mirsharai",
    "Patiya",
    "Rangunia",
    "Raozan",
    "Sandwip",
    "Satkania",
    "Sitakunda"
  ],
  "Chuadanga": [
    "Alamdanga",
    "Chuadanga Sadar",
    "Damurhuda",
    "Jibannagar"
  ],
  "Cox's Bazar": [
    "Chakaria",
    "Cox's Bazar Sadar",
    "Eidgaon",
    "Kutubdia",
    "Maheshkhali",
    "Pekua",
    "Ramu",
    "Teknaf",
    "Ukhia"
  ],
  "Cumilla": [
    "Barura",
    "Brahmanpara",
    "Burichong",
    "Chandina",
    "Chauddagram",
    "Comilla Sadar",
    "Comilla Sadar South",
    "Daudkandi",
    "Debidwar",
    "Homna",
    "Laksam",
    "Meghna",
    "Monohorgonj",
    "Muradnagar",
    "Nangalkot",
    "Titas"
  ],
  "Dhaka": [
    "Dhamrai",
    "Dohar",
    "Keraniganj",
    "Nawabganj",
    "Savar"
  ],
  "Dinajpur": [
    "Biral",
    "Birampur",
    "Birganj",
    "Bochaganj",
    "Chirirbandar",
    "Dinajpur Sadar",
    "Ghoraghat",
    "Hakimpur",
    "Kaharole",
    "Khansama",
    "Nawabganj",
    "Parbatipur",
    "Phulbari"
  ],
  "Faridpur": [
    "Alfadanga",
    "Bhanga",
    "Boalmari",
    "Charbhadrasan",
    "Faridpur Sadar",
    "Madhukhali",
    "Nagarkanda",
    "Sadarpur",
    "Shaltha"
  ],
  "Feni": [
    "Chagalnaiya",
    "Daganbhyan",
    "Feni Sadar",
    "Fhulgazi",
    "Parshuram",
    "Sonagazi"
  ],
  "Gaibandha": [
    "Fulchhari",
    "Gaibandha Sadar",
    "Gobindaganj",
    "Palashbari",
    "Sadullapur",
    "Saghata",
    "Sundarganj"
  ],
  "Gazipur": [
    "Gazipur Sadar",
    "Kaliakior",
    "Kaliganj",
    "Kapasia",
    "Sripur",
    "Tongi"
  ],
  "Gopalganj": [
    "Gopalganj Sadar",
    "Kashiani",
    "Kotalipara",
    "Muksudpur",
    "Tungipara"
  ],
  "Habiganj": [
    "Ajmiriganj",
    "Bahubal",
    "Baniachang",
    "Chunarughat",
    "Habiganj Sadar",
    "Lakhai",
    "Madhabpur",
    "Nabiganj",
    "Shayestaganj"
  ],
  "Jamalpur": [
    "Baksiganj",
    "Dewanganj",
    "Islampur",
    "Jamalpur Sadar",
    "Madarganj",
    "Melandaha",
    "Narundi Police I.C",
    "Sarishabari"
  ],
  "Jashore": [
    "Abhaynagar",
    "Bagherpara",
    "Chaugachha",
    "Jessore Sadar",
    "Jhikargachha",
    "Keshabpur",
    "Manirampur",
    "Sharsha"
  ],
  "Jhalokati": [
    "Jhalokati Sadar",
    "Kathalia",
    "Nalchity",
    "Rajapur"
  ],
  "Jhenaidah": [
    "Harinakunda",
    "Jhenaidah Sadar",
    "Kaliganj",
    "Kotchandpur",
    "Maheshpur",
    "Shailkupa"
  ],
  "Joypurhat": [
    "Akkelpur",
    "Joypurhat Sadar",
    "Kalai",
    "Khetlal",
    "Panchbibi"
  ],
  "Khagrachari": [
    "Dighinala",
    "Khagrachhari",
    "Lakshmichhari",
    "Mahalchhari",
    "Manikchhari",
    "Matiranga",
    "Panchhari",
    "Ramgarh"
  ],
  "Khulna": [
    "Batiaghata",
    "Dacope",
    "Dighalia",
    "Dumuria",
    "Koyra",
    "Paikgachha",
    "Phultala",
    "Rupsa",
    "Terokhada"
  ],
  "Kishoreganj": [
    "Astagram",
    "Bajitpur",
    "Bhairab",
    "Hossainpur",
    "Itna",
    "Karimganj",
    "Katiadi",
    "Kishoreganj Sadar",
    "Kuliarchar",
    "Mithamain",
    "Nikli",
    "Pakundia",
    "Tarail"
  ],
  "Kurigram": [
    "Bhurungamari",
    "Char Rajibpur",
    "Chilmari",
    "Kurigram Sadar",
    "Nageshwari",
    "Phulbari",
    "Rajarhat",
    "Rowmari",
    "Ulipur"
  ],
  "Kushtia": [
    "Bheramara",
    "Daulatpur",
    "Khoksa",
    "Kumarkhali",
    "Kushtia Sadar",
    "Mirpur"
  ],
  "Lakshmipur": [
    "Komol Nagar",
    "Lakshmipur Sadar",
    "Raipur",
    "Ramganj",
    "Ramgati"
  ],
  "Lalmonirhat": [
    "Aditmari",
    "Hatibandha",
    "Kaliganj",
    "Lalmanirhat Sadar",
    "Patgram"
  ],
  "Madaripur": [
    "Dasar",
    "Kalkini",
    "Madaripur Sadar",
    "Rajoir",
    "Shibchar"
  ],
  "Magura": [
    "Magura Sadar",
    "Mohammadpur",
    "Shalikha",
    "Sreepur"
  ],
  "Manikganj": [
    "Daulatpur",
    "Ghior",
    "Harirampur",
    "Manikganj Sadar",
    "Saturia",
    "Shibalaya",
    "Singair"
  ],
  "Maulvibazar": [
    "Barlekha",
    "Juri",
    "Kamalganj",
    "Kulaura",
    "Moulvibazar Sadar",
    "Rajnagar",
    "Sreemangal"
  ],
  "Meherpur": [
    "Gangni",
    "Meherpur Sadar",
    "Mujib Nagar"
  ],
  "Munshiganj": [
    "Gazaria",
    "Lohajang",
    "Munshiganj Sadar",
    "Sirajdikhan",
    "Sreenagar",
    "Tongibari"
  ],
  "Mymensingh": [
    "Bhaluka",
    "Dhobaura",
    "Fulbaria",
    "Gaffargaon",
    "Gauripur",
    "Haluaghat",
    "Ishwarganj",
    "Muktagachha",
    "Mymensingh Sadar",
    "Nandail",
    "Phulpur",
    "Trishal"
  ],
  "Naogaon": [
    "Atrai",
    "Badalgachhi",
    "Dhamoirhat",
    "Manda",
    "Mohadevpur",
    "Naogaon Sadar",
    "Niamatpur",
    "Patnitala",
    "Porsha",
    "Raninagar",
    "Sapahar"
  ],
  "Narail": [
    "Kalia",
    "Lohagara",
    "Narail Sadar"
  ],
  "Narayanganj": [
    "Araihazar",
    "Bandar",
    "Narayanganj Sadar",
    "Rupganj",
    "Siddhirganj",
    "Sonargaon"
  ],
  "Narsingdi": [
    "Belabo",
    "Monohardi",
    "Narsingdi Sadar",
    "Palash",
    "Raipura, Narsingdi",
    "Shibpur"
  ],
  "Natore": [
    "Bagatipara",
    "Baraigram",
    "Lalpur",
    "Natore Sadar"
  ],
  "Nawabganj": [
    "Bholahat",
    "Gomastapur",
    "Nachole",
    "Nawabganj Sadar",
    "Shibganj"
  ],
  "Netrokona": [
    "Atpara",
    "Barhatta",
    "Durgapur",
    "Kalmakanda",
    "Kendua",
    "Khaliajuri",
    "Madan",
    "Mohanganj",
    "Netrokona Sadar",
    "Purbadhala"
  ],
  "Nilphamari": [
    "Dimla",
    "Domar",
    "Jaldhaka",
    "Kishoreganj",
    "Nilphamari Sadar",
    "Saidpur"
  ],
  "Noakhali": [
    "Begumganj",
    "Chatkhil",
    "Companyganj",
    "Hatia",
    "Kobirhat",
    "Noakhali Sadar",
    "Shenbag",
    "Sonaimuri",
    "Suborno Char"
  ],
  "Pabna": [
    "Atgharia",
    "Bera",
    "Bhangura",
    "Chatmohar",
    "Faridpur",
    "Ishwardi",
    "Pabna Sadar",
    "Santhia",
    "Sujanagar"
  ],
  "Panchagarh": [
    "Atwari",
    "Boda",
    "Debiganj",
    "Panchagarh Sadar",
    "Tetulia"
  ],
  "Patuakhali": [
    "Bauphal",
    "Dashmina",
    "Dumki",
    "Galachipa",
    "Kalapara",
    "Mirzaganj",
    "Patuakhali Sadar",
    "Rangabali"
  ],
  "Pirojpur": [
    "Bhandaria",
    "Kaukhali",
    "Mathbaria",
    "Nazirpur",
    "Nesarabad",
    "Pirojpur Sadar",
    "Zianagar"
  ],
  "Rajbari": [
    "Baliakandi",
    "Goalandaghat",
    "Kalukhali",
    "Pangsha",
    "Rajbari Sadar"
  ],
  "Rajshahi": [
    "Bagha",
    "Bagmara",
    "Charghat",
    "Durgapur",
    "Godagari",
    "Mohanpur",
    "Paba",
    "Puthia",
    "Tanore"
  ],
  "Rangamati": [
    "Bagaichhari",
    "Barkal",
    "Belaichhari",
    "Juraichhari",
    "Kaptai",
    "Kaukhali",
    "Langadu",
    "Nannerchar",
    "Rajasthali",
    "Rangamati Sadar"
  ],
  "Rangpur": [
    "Badarganj",
    "Gangachara",
    "Kaunia",
    "Mithapukur",
    "Pirgachha",
    "Pirganj",
    "Rangpur Sadar",
    "Taraganj"
  ],
  "Satkhira": [
    "Assasuni",
    "Debhata",
    "Kalaroa",
    "Kaliganj",
    "Satkhira Sadar",
    "Shyamnagar",
    "Tala"
  ],
  "Shariatpur": [
    "Bhedarganj",
    "Damudya",
    "Gosairhat",
    "Jajira",
    "Naria",
    "Shariatpur Sadar"
  ],
  "Sherpur": [
    "Jhenaigati",
    "Nakla",
    "Nalitabari",
    "Sherpur Sadar",
    "Sreebardi"
  ],
  "Sirajgonj": [
    "Belkuchi",
    "Chauhali",
    "Kamarkhanda",
    "Kazipur",
    "Raiganj",
    "Shahjadpur",
    "Sirajganj Sadar",
    "Tarash",
    "Ullahpara"
  ],
  "Sunamganj": [
    "Bishwamvarpur",
    "Chhatak",
    "Derai",
    "Dharampasha",
    "Dowarabazar",
    "Jagannathpur",
    "Jamalganj",
    "Madhyanagar",
    "Shanthiganj",
    "Sulla",
    "Sunamganj Sadar",
    "Tahirpur"
  ],
  "Sylhet": [
    "Balaganj",
    "Beanibazar",
    "Bishwanath",
    "Companiganj",
    "Dakshin Surma",
    "Fenchuganj",
    "Golapganj",
    "Gowainghat",
    "Jointapur",
    "Kanaighat",
    "Nobigonj",
    "Sylhet Sadar",
    "Zakiganj"
  ],
  "Tangail": [
    "Basail",
    "Bhuapur",
    "Delduar",
    "Dhanbari",
    "Ghatail",
    "Gopalpur",
    "Kalihati",
    "Madhupur",
    "Mirzapur",
    "Nagarpur",
    "Sakhipur",
    "Tangail Sadar"
  ],
  "Thakurgaon": [
    "Baliadangi",
    "Haripur",
    "Pirganj",
    "Ranisankail",
    "Thakurgaon Sadar"
  ]
};

export const DHAKA_CITY_NORTH_AREAS: readonly string[] = [
  "Adabor",
  "Agargaon",
  "Badda",
  "Banani",
  "Baridhara",
  "Bashundhara R/A",
  "Cantonment",
  "Darussalam",
  "Dhamrai",
  "Elephant Road",
  "Farmgate",
  "Gabtoli",
  "Gulshan",
  "Kafrul",
  "Kakrail",
  "Kamalapur",
  "Kazipara",
  "Khilkhet",
  "Kuril",
  "Lalmatia",
  "Malibagh",
  "Mirpur",
  "Mirpur Cantonment",
  "Mirpur DOHS",
  "Mirpur-1",
  "Mirpur-10",
  "Mirpur-11",
  "Mirpur-12",
  "Mirpur-13",
  "Mirpur-14",
  "Mirpur-2",
  "Mirpur-6",
  "Mirpur-7",
  "Mohakhali",
  "Mohakhali DOHS",
  "Niketon",
  "Nikunja",
  "Pallabi",
  "Rampura",
  "Rayer Bazar",
  "Rupnagar",
  "Shah Ali",
  "Sher-e-Bangla Nagar",
  "Shewrapara",
  "Shyamoli",
  "Tejgaon",
  "Tongi",
  "Uttara",
  "Uttarkhan",
  "Vatara"
];

export const DHAKA_CITY_SOUTH_AREAS: readonly string[] = [
  "Agargaon",
  "Airport",
  "Armanitola",
  "Badda",
  "Badda Link Road",
  "Baily Road",
  "Banani",
  "Banasree Block-C",
  "Banglamotor",
  "Bangshal",
  "Baridhara",
  "Basabo",
  "Bashabo",
  "Bashundhara",
  "Basundhara R/A",
  "Basundhara Residential Area",
  "Bijoynagar",
  "Bongshal",
  "Chawkbazar",
  "Dakshinkhan",
  "Darus Salam",
  "Demra",
  "Dhaka Cantonment",
  "Dhanmondi",
  "Dholpur",
  "Elephant Road",
  "Fakirapool",
  "Farmgate",
  "Gendaria",
  "Green Road",
  "Gulshan Model Town",
  "Hatirpool",
  "Islampur",
  "Jatrabari",
  "Jhigatola",
  "Jurain",
  "Kadamtoli",
  "Kakrail",
  "Kalabagan",
  "Kamalapur",
  "Kamrangirchar",
  "Khilgaon",
  "Khilgaon Taltola",
  "Khilkhet",
  "Kotwali",
  "Kotwali Police Line",
  "Lalbagh",
  "Laxmibazar",
  "Malibagh",
  "Malibagh Chowdhurypara",
  "Malibagh Rail Gate",
  "Merul Badda",
  "Middle Badda",
  "Mirpur Cantonment",
  "Moghbazar",
  "Mohakhali",
  "Mohammadpur",
  "Mohammadpur Housing",
  "Mohammadpur Krishi Market",
  "Monipur",
  "Motijheel",
  "Mouchak",
  "Nababganj",
  "Nawabganj",
  "Nayabazar",
  "Nayatola",
  "New Market",
  "Nikunja",
  "North Badda",
  "Notun Bazar",
  "Pallabi Extension",
  "Panthapath",
  "Posta",
  "Postogola",
  "Rampura Bazar",
  "Rayer Bazar",
  "Rupnagar",
  "Shahbag",
  "Shampur",
  "Shantibagh",
  "Shantibagh R/A",
  "Shantinagar",
  "Shyampur",
  "Siddheshwari",
  "South Mugda",
  "Sutrapur",
  "Tanti Bazar",
  "Tikatuli",
  "Uttar Khan",
  "Uttara",
  "Wari",
  "Zigatola"
];

export interface LocationOptionGroup {
  label: string;
  options: readonly string[];
}

export function getAreaGroupsForDistrict(district: string): LocationOptionGroup[] {
  const cleanDistrict = district.trim() || DEFAULT_BD_DISTRICT;
  const upazilas = BD_UPAZILAS_BY_DISTRICT[cleanDistrict] || [];
  if (cleanDistrict.toLowerCase() === 'dhaka') {
    return [
      { label: 'Dhaka North City', options: DHAKA_CITY_NORTH_AREAS },
      { label: 'Dhaka South City', options: DHAKA_CITY_SOUTH_AREAS },
      { label: 'Dhaka Upazilas', options: upazilas },
    ];
  }
  return upazilas.length > 0 ? [{ label: `${cleanDistrict} Upazilas`, options: upazilas }] : [];
}

export function getAllAreaOptionsForDistrict(district: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const group of getAreaGroupsForDistrict(district)) {
    for (const opt of group.options) {
      const key = opt.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        result.push(opt);
      }
    }
  }
  return result;
}

export function composePatientAddress(params: {
  street?: string;
  area?: string;
  district?: string;
}): string {
  const parts: string[] = [];
  const street = (params.street || '').trim();
  const area = (params.area || '').trim();
  const district = (params.district || '').trim();
  if (street) parts.push(street);
  if (area) parts.push(area);
  if (district) parts.push(district);
  return parts.join(', ');
}

export function parsePatientAddress(
  rawAddress?: string | null,
  rawCity?: string | null
): { district: string; area: string; street: string } {
  const trimmedCity = (rawCity || '').trim();
  const matchedCityDistrict = BD_DISTRICTS.find(
    (d) => d.toLowerCase() === trimmedCity.toLowerCase()
  );
  const full = (rawAddress || '').trim();
  if (!full) {
    return {
      district: matchedCityDistrict || DEFAULT_BD_DISTRICT,
      area: '',
      street: '',
    };
  }

  const parts = full.split(',').map((p) => p.trim()).filter(Boolean);
  let district = matchedCityDistrict || DEFAULT_BD_DISTRICT;
  if (parts.length > 0) {
    const lastPart = parts[parts.length - 1];
    const matchedLastDistrict = BD_DISTRICTS.find(
      (d) => d.toLowerCase() === lastPart.toLowerCase()
    );
    if (matchedLastDistrict) {
      district = matchedLastDistrict;
      parts.pop();
    }
  }

  let area = '';
  if (parts.length > 0) {
    const knownAreas = getAllAreaOptionsForDistrict(district);
    const candidate = parts[parts.length - 1];
    const matchedArea = knownAreas.find(
      (a) => a.toLowerCase() === candidate.toLowerCase()
    );
    if (matchedArea) {
      area = matchedArea;
      parts.pop();
    }
  }

  return {
    district,
    area,
    street: parts.join(', '),
  };
}
