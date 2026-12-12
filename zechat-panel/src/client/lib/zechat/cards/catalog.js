// Card catalog — data only. Everything after `export default` is strict JSON:
// the Rust side (prompt.rs) reads this same file to tell the model which cards
// exist, so one entry here is the renderer and the prompt at once.
// Adding a card is adding an entry; see docs/CARDS.md for every key.
export default {
  "fieldLabels": {
    "to": "À", "cc": "Cc", "subject": "Objet", "title": "Titre", "platform": "Canal",
    "due": "Échéance", "date": "Date", "time": "Heure", "place": "Lieu", "store": "Magasin",
    "channel": "Chaîne", "duration": "Durée", "url": "Lien", "query": "Recherche", "engine": "Moteur",
    "source": "Source", "location": "Lieu", "condition": "Conditions", "temperature": "Température",
    "high": "Max.", "low": "Min.", "humidity": "Humidité", "wind": "Vent", "reference": "Référence",
    "translation": "Traduction", "number": "N°", "author": "Auteur", "name": "Nom", "address": "Adresse",
    "distance": "Distance", "feels": "Ressenti", "pop": "Pluie",
    "from": "Départ", "via": "Via", "road": "Route", "portion": "Portion", "total": "Total", "ip": "IP",
    "hostname": "Hôte", "org": "Opérateur", "asn": "AS", "network": "Réseau", "year": "Année",
    "rating": "Note", "genres": "Genres"
  },
  "types": [
    {
      "type": "message", "icon": "message",
      "channels": {
        "email": { "label": "E-mail", "fields": ["to", "subject"] },
        "sms": { "label": "SMS", "fields": ["to"], "limit": 160 },
        "chat": { "label": "Message", "fields": ["to"] },
        "social": { "label": "Post", "fields": [], "limit": 280 },
        "commit": { "label": "Commit", "fields": [] }
      }
    },
    {
      "type": "weather", "icon": "sun", "label": "Météo", "aliases": ["forecast"],
      "fields": ["location", "condition", "temperature", "feels", "high", "low", "pop", "humidity", "wind"],
      "prompt": "`weather` — **convert the forecast tool result into this exact card shape; do not pass through its raw field names or omit values you just used in prose.** Include `location`, `condition`, `icon` (one weather emoji), `temp`, `feels_like`, `pop` (chance of rain, 0–1), `humidity`, `wind`, `advice` (the how-to-prepare line), and `days`: one object per forecast day with `date`, `condition`, `icon`, `high`, `low`, `pop`. Map an adapter's `temperature_2m_max`/`temperature_2m_min` to `high`/`low` and `precipitation_probability_max` to `pop`. A multi-day answer must carry populated `days` rows — date-only rows are invalid. Do not generate a separate chart for an ordinary forecast: the weather card plots its trend from `days`."
    },
    {
      "type": "results", "icon": "search", "label": "Résultats", "presentation": "items", "player": true,
      "aliases": ["websearch", "web", "videos"], "fields": ["title", "query"],
      "prompt": "`results` and `youtube` — a `results` array (`videos` is accepted), one object per hit with `title`, `url`, `channel` or `source`, `published_at`, and `description` (a 6–12 word \"why this one\", not the full blurb). Cap it at about five rows unless more were asked for. A YouTube row is rendered with its real thumbnail and plays inside the card, derived from the URL — never add a thumbnail field. Use a single-object `youtube` or `link` card (`title`, `url`, `channel`, `published_at`, `description`) when you are recommending exactly one."
    },
    {
      "type": "youtube", "icon": "play", "label": "Vidéo", "aliases": ["yt", "video"], "player": true,
      "fields": ["title", "channel", "duration", "url"]
    },
    {
      "type": "event", "icon": "calendar", "label": "Événement", "presentation": "event",
      "aliases": ["calendar", "appointment", "meeting"], "fields": ["title", "date", "time", "place"],
      "prompt": "`event` — `title`, `date`, `time`, `place`, and the body as the agenda or details."
    },
    {
      "type": "checklist", "icon": "checklist", "label": "Liste", "presentation": "checklist",
      "aliases": ["todo", "list"], "fields": ["title", "due"],
      "prompt": "`checklist` and `shopping` — an `items` array of strings, or objects with `name` and `done`."
    },
    {
      "type": "shopping", "icon": "checklist", "label": "Courses", "presentation": "checklist",
      "aliases": ["groceries", "courses"], "fields": ["title", "store"]
    },
    {
      "type": "email", "icon": "send", "label": "E-mail", "aliases": ["mail"], "fields": ["to", "cc", "subject"],
      "prompt": "`email` — `to`, `cc`, `subject`, `body`. `sms` — `to`, `body` (160 characters). `post` — `platform`, `body` (280 characters)."
    },
    { "type": "sms", "icon": "message", "label": "SMS", "aliases": ["text-message", "whatsapp"], "fields": ["to"], "limit": 160 },
    {
      "type": "post", "icon": "send", "label": "Publication", "aliases": ["social", "socialnet", "tweet", "linkedin"],
      "fields": ["platform"], "limit": 280
    },
    {
      "type": "map", "icon": "external", "label": "Lieu", "aliases": ["place", "location", "address"],
      "fields": ["name", "address", "distance", "duration", "url"],
      "prompt": "`map` — `name`, `address`, `distance`, `duration`, `url`. `search` — `query`, `engine`, `url`."
    },
    { "type": "search", "icon": "search", "label": "Recherche", "aliases": ["query"], "fields": ["query", "engine", "url"] },
    { "type": "link", "icon": "external", "label": "Lien", "aliases": ["url", "bookmark", "article"], "fields": ["title", "source", "url"] },
    {
      "type": "route", "icon": "arrow-right", "label": "Itinéraire", "presentation": "rows",
      "aliases": ["trip", "drive", "driving", "roads", "itinerary", "directions"],
      "fields": ["from", "to", "via", "distance", "duration"], "rows": ["roads", "legs", "steps"],
      "map": { "links": [{ "label": { "fr": "Carte", "en": "Map" }, "icon": "external", "url": "https://www.google.com/maps/dir/?api=1&travelmode=driving&origin={from}&destination={to}" }] },
      "prompt": "`route` — `from`, `to`, `via`, `distance`, `duration`; rows are the main roads (`title` \"A7\", `value` \"191 km\")."
    },
    {
      "type": "aires", "icon": "tint", "label": "Aires", "presentation": "rows",
      "aliases": ["aire", "service-areas"], "fields": ["road", "place"], "rows": ["aires", "stations"],
      "prompt": "`aires` — `road` or `place`; one row per service area: `meta` commune and services, `value` the fuel price that matters (\"Gazole 1,849 €\")."
    },
    {
      "type": "fuel", "icon": "tint", "accent": "warn", "label": { "fr": "Carburant", "en": "Fuel" }, "presentation": "rows",
      "aliases": ["carburant", "gas", "petrol", "essence", "gazole", "stations"],
      "labels": { "fuel": { "fr": "Carburant", "en": "Fuel" } },
      "map": {
        "head": { "fuel": "{fuel}", "place": "{place,sections.0.label}" },
        "rows": ["stations", "items", "sections.items"],
        "row": {
          "title": "{name,address}",
          "meta": ["{km|km}", "{name?{address}}", "{services}"],
          "value": "{price|eur}",
          "badges": ["{open_24h?24/24}", { "fr": "{motorway?Autoroute}", "en": "{motorway?Motorway}" }, { "fr": "{stale?Prix ancien}", "en": "{stale?Old price}" }],
          "url": "https://www.google.com/maps/search/?api=1&query={address,name}"
        },
        "highlight": "first"
      },
      "prompt": "`fuel` — nearest or cheapest stations: `fuel` (the fuel name), `place`, and `stations`: the tool's station objects copied as they are (`address`, `km`, `price`, `services`, `open_24h`, `updated`), cheapest first."
    },
    {
      "type": "geo", "icon": "external", "accent": "brand", "label": { "fr": "Géographie", "en": "Geography" },
      "aliases": ["geography", "commune", "city", "ville", "town", "department", "region"],
      "labels": {
        "department": { "fr": "Département", "en": "Department" }, "region": { "fr": "Région", "en": "Region" },
        "population": "Population", "area": { "fr": "Superficie", "en": "Area" },
        "density": { "fr": "Densité", "en": "Density" }, "postcodes": { "fr": "Code postal", "en": "Postcode" },
        "insee": "INSEE"
      },
      "map": {
        "one": ["places", "results"],
        "head": {
          "name": "{name}", "department": "{dept.name} ({dept.code})", "region": "{region}",
          "population": "{population|num}", "area": "{area_km2|num} km²", "density": "{density|num} /km²",
          "postcodes": "{postcodes}", "insee": "{insee}"
        },
        "rows": ["places", "results"],
        "row": { "title": "{name}", "meta": ["{dept.name}", "{region}"], "value": "{population|num}" },
        "links": [{ "label": { "fr": "Carte", "en": "Map" }, "icon": "external", "url": "https://www.openstreetmap.org/search?query={loc,name}" }]
      },
      "prompt": "`geo` — a commune, department or region: the place tool's objects copied as they are in `places` (`name`, `dept`, `region`, `population`, `area_km2`, `density`, `postcodes`, `insee`, `loc`)."
    },
    {
      "type": "medicine", "icon": "shield", "accent": "ok", "label": { "fr": "Médicament", "en": "Medicine" },
      "aliases": ["medicament", "médicament", "drug", "medication", "bdpm"],
      "labels": {
        "holder": { "fr": "Titulaire", "en": "Holder" }, "substances": { "fr": "Substances", "en": "Substances" },
        "form": { "fr": "Forme", "en": "Form" }, "price": { "fr": "Prix", "en": "Price" },
        "reimbursed": { "fr": "Remboursé", "en": "Reimbursed" }, "status": { "fr": "Statut", "en": "Status" }
      },
      "map": {
        "one": ["medicines", "items", "sections.items"],
        "head": {
          "name": "{name}", "substances": "{substances}", "form": "{form} {routes?· {routes}}", "holder": "{holder}",
          "price": "{price_from|eur}", "reimbursed": "{reimbursed}",
          "status": { "fr": "{needs_prescription?Sur ordonnance}{shortage?Rupture : {shortage}}", "en": "{needs_prescription?Prescription only}{shortage?Shortage: {shortage}}" }
        },
        "rows": ["medicines", "items", "sections.items"],
        "row": {
          "title": "{name}", "meta": ["{substances}", "{holder}"], "value": "{price_from|eur}",
          "badges": ["{needs_prescription?Rx}", "{reimbursed}", { "fr": "{shortage?Rupture}", "en": "{shortage?Shortage}" }],
          "url": "https://base-donnees-publique.medicaments.gouv.fr/medicament/{cis}/extrait"
        },
        "sections": [
          { "label": "Indications", "text": "{sections.indications.text,indications}", "fold": true },
          { "label": { "fr": "Posologie", "en": "Dosage" }, "text": "{sections.dosage.text,dosage}", "fold": true },
          { "label": { "fr": "Contre-indications", "en": "Contraindications" }, "text": "{sections.contraindications.text,contraindications}", "fold": true }
        ],
        "links": [{ "label": "BDPM", "icon": "external", "url": "{url}" }]
      },
      "prompt": "`medicine` — the medicine tool's objects copied as they are in `medicines` (`name`, `cis`, `substances`, `holder`, `price_from`, `reimbursed`, `needs_prescription`); for one medicine in detail also `form`, `url` and `sections` (indications, dosage, contraindications) as returned. Information, never a prescription."
    },
    {
      "type": "translation", "icon": "message", "accent": "#9b7ad9", "label": { "fr": "Traduction", "en": "Translation" },
      "aliases": ["translate", "traduction"],
      "labels": { "from": { "fr": "De", "en": "From" }, "to": { "fr": "Vers", "en": "To" } },
      "map": {
        "head": { "from": "{source_lang,from}", "to": "{target_lang,to}" },
        "sections": [
          { "label": { "fr": "Original", "en": "Original" }, "text": "{source,original}" },
          { "label": { "fr": "Traduction", "en": "Translation" }, "text": "{translation,translated}", "lead": true },
          { "label": { "fr": "Prononciation", "en": "Pronunciation" }, "text": "{pronunciation,romanization}" }
        ],
        "copy": "{translation,translated}"
      },
      "prompt": "`translation` — `source_lang`, `target_lang`, `source` (the original text), `translation`, and `pronunciation` when the script is not Latin."
    },
    {
      "type": "stackoverflow", "icon": "code", "accent": "warn", "label": { "fr": "Réponses", "en": "Answers" },
      "aliases": ["stackexchange", "so", "askubuntu", "serverfault", "superuser", "qa"],
      "map": {
        "head": { "query": "{query}" },
        "rows": ["questions", "items", "sections.items"],
        "row": {
          "title": "{title}", "meta": ["{tags}", "{views|num} 👁"], "value": "▲ {score}",
          "badges": ["{answer.accepted?✓}"], "url": "{link,url}",
          "detail": "{answer.text,answer}", "detailLabel": { "fr": "Réponse", "en": "Answer" }
        }
      },
      "prompt": "`stackoverflow` — `query`, and `questions`: the Stack Exchange tool's question objects copied as they are (`title`, `link`, `score`, `tags`, `views`, `answer` with its `text` and `accepted`). The answer folds open inside the card."
    },
    {
      "type": "github", "icon": "code", "accent": "#4b98d4", "label": "GitHub", "aliases": ["repo", "repository", "git"],
      "labels": {
        "stars": { "fr": "Étoiles", "en": "Stars" }, "licence": { "fr": "Licence", "en": "Licence" },
        "languages": { "fr": "Langages", "en": "Languages" }, "release": "Release",
        "pushed": { "fr": "Dernier push", "en": "Last push" }
      },
      "map": {
        "one": ["repos", "sheets"],
        "head": {
          "stars": "{stars|num}", "licence": "{licence}", "languages": "{languages}",
          "release": "{release.tag} {release.date?· {release.date|date}}", "pushed": "{pushed|date}"
        },
        "body": "{description}",
        "rows": ["repos", "sheets"],
        "row": { "title": "{repo}", "meta": ["{description}"], "value": "★ {stars|num}", "url": "{url}" },
        "links": [
          { "label": "GitHub", "icon": "external", "url": "{url}" },
          { "label": "Site", "icon": "external", "url": "{homepage}" }
        ]
      },
      "prompt": "`github` — `repos`: the GitHub tool's repository sheets copied as they are (`repo`, `url`, `description`, `stars`, `licence`, `languages`, `release`, `pushed`, `homepage`)."
    },
    {
      "type": "company", "icon": "layers", "accent": "#4b98d4", "label": { "fr": "Entreprise", "en": "Company" },
      "aliases": ["entreprise", "siren", "business", "societe", "société"],
      "labels": {
        "siren": "SIREN", "legal_form": { "fr": "Forme", "en": "Legal form" }, "naf": "NAF",
        "created": { "fr": "Création", "en": "Created" }, "headcount": { "fr": "Effectif", "en": "Staff" },
        "directors": { "fr": "Dirigeants", "en": "Directors" }
      },
      "map": {
        "one": ["companies", "items", "sections.items"],
        "head": {
          "name": "{name}", "siren": "{siren}", "address": "{address}", "legal_form": "{legal_form}", "naf": "{naf}",
          "created": "{created|date}", "headcount": "{headcount}", "directors": "{directors}"
        },
        "rows": ["companies", "items", "sections.items"],
        "row": {
          "title": "{name}", "meta": ["{address}", "{legal_form}"], "value": "{siren}",
          "url": "https://annuaire-entreprises.data.gouv.fr/entreprise/{siren}"
        },
        "links": [{ "label": { "fr": "Annuaire", "en": "Registry" }, "icon": "external", "url": "https://annuaire-entreprises.data.gouv.fr/entreprise/{siren}" }]
      },
      "prompt": "`company` — `companies`: the company tool's objects copied as they are (`name`, `siren`, `address`, `legal_form`, `naf`, `created`, `headcount`, `directors`)."
    },
    {
      "type": "clock", "icon": "clock", "label": "Heures", "presentation": "rows",
      "aliases": ["time", "world-clock", "worldclock", "timezones"], "fields": ["reference"], "rows": ["places", "clocks", "zones"],
      "prompt": "`clock` — `reference`; one row per place: `value` the local time, `meta` the date or UTC offset."
    },
    {
      "type": "nutrition", "icon": "zap", "label": "Nutrition", "presentation": "rows",
      "aliases": ["calories", "food", "nutrients"], "fields": ["portion", "total"], "rows": ["foods", "products"],
      "prompt": "`nutrition` — `portion`, `total`; one row per food: `value` \"250 kcal\", `meta` the portion and protein / carbs / fat."
    },
    {
      "type": "ip", "icon": "plug", "label": "Adresse IP", "presentation": "rows",
      "aliases": ["ipinfo", "ip-info", "whois"], "fields": ["ip", "hostname", "location", "org", "asn", "network"],
      "rows": ["lookups", "addresses"],
      "prompt": "`ip` — for one address `ip`, `hostname`, `location`, `org`, `asn`, `network`; for several, one row each (`title` the address, `meta` location and operator)."
    },
    {
      "type": "movie", "icon": "star", "label": "Film", "presentation": "rows",
      "aliases": ["movies", "film", "films", "tmdb"], "fields": ["title", "year", "rating", "genres"], "rows": ["movies", "films"],
      "prompt": "`movie` — one film: `title`, `year`, `rating`, `genres`, `url`, the overview as the body; several: rows with `meta` \"2024 · Drame\" and `value` the rating."
    },
    {
      "type": "tv", "icon": "monitor", "label": "Programme TV", "presentation": "rows",
      "aliases": ["epg", "guide", "programme", "channels"], "fields": ["channel", "date"], "rows": ["programmes", "programs", "channels"],
      "prompt": "`tv` — `channel`, `date`; one row per programme: `title` the programme, `meta` the channel, `value` the start time."
    },
    {
      "type": "images", "icon": "art", "label": "Images", "presentation": "gallery",
      "aliases": ["image", "photos", "pictures", "gallery"], "fields": ["query"],
      "prompt": "`images` — `query` and an `images` array, one object per hit with `url` (the image file itself), `page_url`, `title`: the card shows the pictures. Never invent an image URL."
    },
    {
      "type": "news", "icon": "file-text", "label": "Actualités", "presentation": "items",
      "aliases": ["headlines", "actualites", "press"], "fields": ["query", "source"],
      "prompt": "`news` — `query` or `source`, and a `results` array as for `results`, with the outlet as `source` and `published_at`."
    },
    {
      "type": "wiki", "icon": "info", "label": "Wikipédia", "aliases": ["wikipedia", "encyclopedia"], "fields": ["title"],
      "prompt": "`wiki` — `title`, `url`, and the extract as the body."
    },
    {
      "type": "pericope", "icon": "document", "label": "Lecture",
      "aliases": ["bible", "scripture", "reading", "gospel"], "fields": ["reference", "translation", "date"],
      "prompt": "`pericope` — `reference`, `translation`, `date`, and the text as the body. `hymn` — `number`, `title`, `author`. `note` — `title` and the note as the body. `verse` for a poem, where the line breaks are the content."
    },
    {
      "type": "hymn", "icon": "edit", "label": "Cantique",
      "aliases": ["hira", "fihirana", "chant", "cantique", "hymne", "song"], "fields": ["number", "title", "author"]
    },
    { "type": "note", "icon": "edit", "label": "Note", "fields": ["title"] },
    { "type": "verse", "icon": "edit", "label": "Texte", "aliases": ["poem"], "fields": ["title"] },
    {
      "type": "suggest", "icon": "sparkle", "label": "Ensuite", "presentation": "chips", "fields": [],
      "aliases": ["suggestions", "next", "followup", "follow-up", "actions", "prompts"]
    }
  ]
};
