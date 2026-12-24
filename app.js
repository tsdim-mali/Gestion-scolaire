"use strict";

// >>> COLLEZ ICI l'URL de déploiement Apps Script (elle se termine par /exec)
const API_URL = "https://script.google.com/macros/s/AKfycbwd8wqfWUrZp-gWcjrpZsI6YNZQeQarBB3mUUbH_UYfbkh8TTU4bVa8QG_Hf3mO5E9I/exec";

const ROOT = document.getElementById("app");
const S = {
    token: sessionStorage.getItem("gs_token") || "",
    user: lireJson(sessionStorage.getItem("gs_user")),
    flash: null,
    renderId: 0
};

/** Super admin ou admin : mêmes droits de gestion (le super admin gère en plus les admins). */
function estAdmin() { return !!S.user && (S.user.role === "ADMIN" || S.user.role === "SUPER_ADMIN"); }

function lireJson(s) { try { return JSON.parse(s); } catch (e) { return null; } }

// Classes dont la liste d'élèves est dépliée (conservé après chaque rechargement de la page).
S.ouvertes = new Set((lireJson(sessionStorage.getItem("gs_ouvertes")) || []).map(String));

/** Échappe tout texte venant du serveur avant de l'insérer dans le HTML (anti-XSS). */
function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
}

function flash(msg, type) { S.flash = { msg: msg, type: type || "success" }; }

function viderSession() {
    S.token = ""; S.user = null;
    sessionStorage.removeItem("gs_token");
    sessionStorage.removeItem("gs_user");
}

// ---------------------------------------------------------------------
// Appel du serveur Apps Script (text/plain : évite la requête CORS préalable)
// ---------------------------------------------------------------------
async function api(action, params) {
    if (!API_URL) throw new Error("API_URL n'est pas configurée dans app.js (voir le README).");
    let res, json;
    try {
        res = await fetch(API_URL, {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify({ action: action, token: S.token, params: params || {} })
        });
    } catch (e) {
        throw new Error("Connexion impossible au serveur. Vérifiez votre réseau.");
    }
    try { json = await res.json(); } catch (e) { throw new Error("Réponse invalide du serveur."); }
    if (!json.ok) {
        if (json.error === "AUTH") {
            viderSession();
            flash("Session expirée, reconnectez-vous.", "error");
            location.hash = "#/login";
            throw new Error("Session expirée, reconnectez-vous.");
        }
        throw new Error(json.error || "Erreur inconnue.");
    }
    return json.data;
}

// ---------------------------------------------------------------------
// Routage et rendu
// ---------------------------------------------------------------------
function route() {
    const h = location.hash || "#/";
    const morceaux = h.slice(1).split("?");
    return { path: morceaux[0] || "/", q: new URLSearchParams(morceaux[1] || "") };
}

async function render() {
    const id = ++S.renderId;
    const r = route();
    if (!S.token) {
        if (r.path !== "/login") { location.hash = "#/login"; return; }
        return afficher(id, pageLogin());
    }
    if (r.path === "/login") { location.hash = "#/"; return; }
    try {
        const role = S.user.role, adm = estAdmin();
        let html;
        if (r.path === "/compte") html = pageCompte();
        else if (r.path === "/admins" && role === "SUPER_ADMIN") html = await pageAdmins();
        else if (r.path === "/classes" && adm) html = await pageClasses();
        else if (r.path === "/eleves" && adm) html = await pageEleves();
        else if (r.path === "/releves" && adm) html = await pageReleves(r.q);
        else if (r.path === "/passage" && adm) html = await pagePassage(r.q);
        else if (r.path === "/annuel" && adm) html = await pageAnnuel(r.q);
        else if (r.path === "/releve" && adm) html = await pageReleve(r.q);
        else if (r.path === "/paiements" && adm) html = await pagePaiements(r.q);
        else if (role === "ELEVE") html = await pageEleve(r.q);
        else html = await pageDashboard(r.q);
        afficher(id, html);
    } catch (e) {
        afficher(id, '<div class="card"><p class="err">' + esc(e.message) + "</p></div>");
    }
}

function afficher(id, html) {
    if (id !== S.renderId) return;   // une page plus récente a été demandée
    ROOT.innerHTML = layout(html);
    filtrerEleves();   // réapplique la recherche en cours (page « Gérer Élèves »)
}

/** Minuscules sans accents : « Coulibaly », « coulibály » et « COULIBALY » se valent. */
function normaliser(s) {
    return String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

/** Filtre la liste des élèves selon le texte du champ de recherche. */
function filtrerEleves() {
    const champ = ROOT.querySelector("#rechercheEleve");
    if (!champ) return;
    S.recherche = champ.value;
    const q = normaliser(champ.value);
    let total = 0;
    ROOT.querySelectorAll("details.classe-bloc").forEach(function (bloc) {
        let n = 0;
        bloc.querySelectorAll(".carte-eleve").forEach(function (c) {
            const visible = !q || String(c.dataset.recherche).indexOf(q) >= 0;
            c.hidden = !visible;
            if (visible) n++;
        });
        total += n;
        bloc.hidden = !!q && n === 0;                 // classe sans résultat : masquée
        if (q && n > 0 && !bloc.open) {               // classe avec résultat : dépliée automatiquement
            bloc.dataset.auto = "1";
            bloc.open = true;
        } else if (!q && bloc.dataset.auto === "1") { // recherche effacée : on remet l'état d'origine
            delete bloc.dataset.auto;
            bloc.open = S.ouvertes.has(String(bloc.dataset.classe));
        }
    });
    const info = ROOT.querySelector("#resultatRecherche");
    if (info) info.textContent = !q ? "" : total ? total + " résultat" + (total > 1 ? "s" : "") : "Aucun élève trouvé.";
}

function layout(contenu) {
    const f = S.flash; S.flash = null;
    let nav = "";
    if (S.token && S.user) {
        const role = S.user.role;
        const nomEc = (S.ecole && S.ecole.nom) ? S.ecole.nom : "GESTION SCOLAIRE";
        const marque = role === "SUPER_ADMIN" ? '<a class="brand admin" href="#/">' + esc(nomEc) + ' · SUPER ADMIN</a>'
            : role === "ADMIN" ? '<a class="brand admin" href="#/">' + esc(nomEc) + '</a>'
            : role === "ENSEIGNANT" ? '<a class="brand ens" href="#/">ESPACE ENSEIGNANT</a>'
            : '<a class="brand eleve" href="#/">ESPACE ÉLÈVE</a>';
        const liens = [];
        if (role !== "ELEVE") liens.push('<a href="#/">Classements &amp; Notes</a>');
        if (estAdmin()) {
            liens.push('<a href="#/classes">Structure, Profs &amp; Sessions</a>');
            liens.push('<a href="#/eleves">👥 Gérer Élèves</a>');
            liens.push('<a href="#/releves">📄 Relevés de notes</a>');
            liens.push('<a href="#/paiements">💰 Paiements</a>');
        }
        if (estAdmin()) liens.push('<a href="#/annuel">📊 Annuel &amp; Export</a>');
        if (estAdmin()) liens.push('<a href="#/passage">🎓 Passage</a>');
        if (role === "SUPER_ADMIN") liens.push('<a href="#/admins">🛡️ Administrateurs</a>');
        nav = '<nav class="nav"><div class="nav-in">' + marque + '<div class="nav-links">' + liens.join("") +
            '<a class="user" href="#/compte">' + esc(S.user.username) + "</a>" +
            '<button type="button" class="linklike" data-click="logout">Déconnexion</button></div></div></nav>';
    }
    const bandeau = f ? '<div class="flash ' + esc(f.type) + ' no-print">' + esc(f.msg) + "</div>" : "";
    return nav + '<div class="wrap">' + bandeau + contenu + "</div>";
}

// ---------------------------------------------------------------------
// Petits composants
// ---------------------------------------------------------------------
function badgeMoy(m, dix) {
    if (m == null) return '<span class="badge muted">Pas de note</span>';
    return '<span class="badge ' + (m >= 10 ? "ok" : "ko") + '">' + esc(bareme(m, dix)) + (dix ? " / 10" : " / 20") + "</span>";
}
function badgeNote(n, dix) {
    if (n == null) return '<span class="doux">—</span>';
    return '<span class="badge ' + (n >= 10 ? "ok" : "ko") + '">' + esc(bareme(n, dix)) + "</span>";
}
function options(liste, valeur, libelle, choisie) {
    return liste.map(function (x) {
        return '<option value="' + esc(x[valeur]) + '"' + (x[valeur] === choisie ? " selected" : "") + ">" + esc(libelle(x)) + "</option>";
    }).join("");
}

// ---------------------------------------------------------------------
// Section « Fondamental » : Jardin, 1ère à 9ème année (séparée des autres classes)
// ---------------------------------------------------------------------
const NIVEAUX_FONDA = ["Jardin", "1ère année", "2ème année", "3ème année", "4ème année",
    "5ème année", "6ème année", "7ème année", "8ème année", "9ème année"];

function niveauFonda(texte) {
    const n = normaliser(texte);
    if (/jardin|maternelle/.test(n)) return 0;
    const m = /^([1-9])\s*(?:e|eme|ere|re|er|ieme)?\s*(?:annee|an)?$/.exec(n);
    return m ? parseInt(m[1], 10) : -1;
}
/** Une classe est « fondamentale » si son niveau (ou son nom) est Jardin ou 1ère…9ème année. */
function estFondamental(c) {
    return niveauFonda(c.niveau) >= 0 || niveauFonda(c.nom) >= 0;
}
function ordreFonda(c) {
    return Math.max(niveauFonda(c.niveau), niveauFonda(c.nom));
}
/** Sépare les classes en { fonda (triées Jardin→9ème), autres }. */
function separerClasses(classes) {
    const fonda = classes.filter(estFondamental).sort(function (a, b) { return ordreFonda(a) - ordreFonda(b); });
    const autres = classes.filter(function (c) { return !estFondamental(c); });
    return { fonda: fonda, autres: autres };
}
// Barème : de Jardin à la 6ème année, notes et moyennes sur /10.
// Le serveur continue d'enregistrer et de calculer sur /20 : on convertit à l'affichage et à la saisie.
function classeSurDix(c) {
    if (!c) return false;
    const n = ordreFonda(c);
    return n >= 0 && n <= 6;
}
/** Valeur /20 du serveur convertie dans le barème de la classe (2 décimales). */
function bareme(v, dix) {
    return v == null || v === "" || !dix ? v : Math.round(Number(v) * 50) / 100;
}

const TITRE_FONDA = "🧒 Fondamental (Jardin à 9ème année)";
const TITRE_AUTRES = "🎓 Autres classes";

/** Liste de classes en <option>, groupées en deux <optgroup> quand les deux sections existent. */
function optionsClasses(classes, choisie) {
    const g = separerClasses(classes);
    const lib = function (c) { return c.nom; };
    if (!g.fonda.length || !g.autres.length) return options(classes, "id", lib, choisie);
    return '<optgroup label="' + esc(TITRE_FONDA) + '">' + options(g.fonda, "id", lib, choisie) + "</optgroup>" +
        '<optgroup label="' + esc(TITRE_AUTRES) + '">' + options(g.autres, "id", lib, choisie) + "</optgroup>";
}
/** Affiche deux sections titrées (Fondamental / Autres) avec le rendu d'une classe donné par `rendu`. */
function sectionsClasses(classes, rendu, vide) {
    if (!classes.length) return vide;
    const g = separerClasses(classes);
    const bloc = function (titre, liste) {
        return liste.length ? '<h3 class="section-titre">' + titre + " <span class='doux'>(" + liste.length + ")</span></h3>" + liste.map(rendu).join("") : "";
    };
    return bloc(TITRE_FONDA, g.fonda) + bloc(TITRE_AUTRES, g.autres);
}

function moisCourant() {
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
}
function moisEnLettres(m) {
    const p = String(m).split("-");
    if (p.length !== 2) return String(m);
    const nom = new Date(+p[0], +p[1] - 1, 1).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
    return nom.charAt(0).toUpperCase() + nom.slice(1);
}
function fcfa(n) {
    return Number(n || 0).toLocaleString("fr-FR");
}

// ---------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------
function pageLogin() {
    const alerte = API_URL ? "" : '<div class="flash error">Configurez API_URL dans app.js (voir le README).</div>';
    return alerte + '<div class="card narrow"><h2>🔐 Connexion au système</h2>' +
        '<form data-act="login" class="stack">' +
        '<div><label>Identifiant</label><input name="username" required autocomplete="username"></div>' +
        '<div><label>Mot de passe</label><input type="password" name="password" required autocomplete="current-password"></div>' +
        '<button class="btn primary" type="submit" style="width:100%">Se connecter</button></form></div>';
}

function pageCompte() {
    return '<div class="card narrow"><h2>🔑 Mon compte — ' + esc(S.user.username) + "</h2>" +
        '<form data-act="changePassword" data-reset class="stack">' +
        '<div><label>Mot de passe actuel</label><input type="password" name="ancien" required autocomplete="current-password"></div>' +
        '<div><label>Nouveau mot de passe (8 caractères min.)</label><input type="password" name="nouveau" required minlength="8" autocomplete="new-password"></div>' +
        '<button class="btn primary" type="submit" style="width:100%">Changer le mot de passe</button></form></div>';
}

async function pageDashboard(q) {
    const d = await api("dashboard", { sessionId: q.get("s"), classeId: q.get("c") });
    if (d.ecole) S.ecole = d.ecole;
    const admin = estAdmin();
    const suffixeClasse = d.classeId ? "&c=" + d.classeId : "";

    let onglets = "";
    if (admin) {
        onglets = '<div class="card no-print"><div class="row between"><p class="eyebrow">' + esc(d.titre) + "</p>" +
            '<form data-act="setTitre" class="row"><input name="titre" value="' + esc(d.titre) + '" required maxlength="150" style="width:260px">' +
            '<button class="btn blue small" type="submit">📝 Enregistrer</button></form></div><div class="tabs">' +
            d.sessions.map(function (s) {
                return '<a class="tab' + (s.id === d.sessionId ? " active" : "") + '" href="#/?s=' + s.id + suffixeClasse + '">📂 ' + esc(s.nom) +
                    (s.statut === "ACTIVE" ? ' <span class="pill">ACTUEL</span>' : "") + "</a>";
            }).join("") + "</div></div>";
    }

    const bandeau = '<div class="periode"><div><p class="eyebrow">Période observée</p><h2>🔍 ' + esc(d.sessionNom) + "</h2></div>" +
        (d.historique ? '<span class="badge" style="background:#f59e0b;color:#1c1917">📄 CONSULTATION HISTORIQUE (ARCHIVE)</span>'
            : '<span class="badge" style="background:#10b981;color:#fff">✍️ SESSION EN COURS DE SAISIE</span>') + "</div>";

    const carteTaux = d.estProf ? "" :
        '<div class="card stat"><div class="lib">Taux de réussite (classe choisie)</div><div class="val ok">' +
        (d.stats.taux == null ? "—" : esc(d.stats.taux) + "%") + "</div></div>";
    const stats = '<div class="' + (d.estProf ? "grid2" : "grid3") + '">' +
        '<div class="card stat"><div class="lib">Nombre de classes</div><div class="val">' + esc(d.stats.classes) + "</div></div>" +
        '<div class="card stat"><div class="lib">Élèves de la session</div><div class="val">' + esc(d.stats.eleves) + "</div></div>" +
        carteTaux + "</div>";

    const choix = '<div class="card"><h2>Sélectionner la classe à observer</h2><form data-nav="dash" data-s="' + esc(d.sessionId) + '" class="row">' +
        '<select name="c" style="min-width:260px"><option value="">-- Choisir la classe --</option>' +
        optionsClasses(d.classes, d.classeId) +
        '</select><button class="btn primary" type="submit">Afficher</button></form></div>';

    let detail = "";
    if (d.classeId) {
        const dix = classeSurDix(d.classes.find(function (c) { return String(c.id) === String(d.classeId); }));
        if (!d.estProf) {
            const lignesRang = d.classement.length ? d.classement.map(function (l) {
                return "<tr><td class='rang'>" + (l.rang == null ? "—" : l.rang + (l.rang === 1 ? "er" : "e")) + "</td><td><b>🎓 " + esc(l.nom) +
                    "</b></td><td class='c'>" + badgeMoy(l.moy, dix) + "</td></tr>";
            }).join("") : '<tr><td colspan="3" class="vide">Aucun élève dans cette classe pour cette session.</td></tr>';
            detail += '<div class="card"><h2>📋 Rang et moyennes</h2><div class="table-wrap"><table><thead><tr><th>Rang</th><th>Nom &amp; Prénom</th><th class="c">Moyenne période</th></tr></thead><tbody>' +
                lignesRang + "</tbody></table></div></div>";
        }

        let corps;
        if (d.notes.length) {
            corps = '<div class="table-wrap"><table><thead><tr><th>Élève</th><th>Matière</th><th class="c">Note enregistrée</th><th class="r">Modifier la note</th></tr></thead><tbody>' +
                d.notes.map(function (n) {
                    const saisie = d.peutModifier
                        ? '<form data-act="setNote" class="inline"><input type="hidden" name="id" value="' + n.id + '">' +
                          (dix ? '<input type="hidden" name="surDix" value="1">' : "") +
                          '<input type="number" name="valeur" step="0.01" min="0" max="' + (dix ? 10 : 20) + '" value="' + (n.note == null ? "" : esc(bareme(n.note, dix))) + '">' +
                          '<button class="btn green small" type="submit">Enregistrer</button></form>'
                        : '<span class="doux">🔒 Archive</span>';
                    return "<tr><td><b>" + esc(n.eleve) + "</b></td><td>" + esc(n.matiere) + ' <span class="doux">(Coef ' + esc(n.coef) + ")</span></td><td class='c'>" +
                        badgeNote(n.note, dix) + "</td><td class='r'>" + saisie + "</td></tr>";
                }).join("") + "</tbody></table></div>";
        } else {
            corps = '<div class="vide">Aucune donnée d\'évaluation pour cette classe dans cet onglet.</div>';
        }
        detail += '<div class="card"><h2>🎯 Cahier de notes — laisser vide = non saisie</h2>' + corps + "</div>";
    }
    return onglets + bandeau + stats + choix + detail;
}

/** Nombre à la française (virgule décimale). */
function fnum(n) { return n == null ? "—" : String(n).replace(".", ","); }
function fcoef(n) { return String(n).replace(".", ","); }

/** Relevé de notes d'un élève (affiché à l'écran et imprimé). `r` vient de l'action « releve ». */
function htmlReleve(r, dix) {
    if (dix === undefined) dix = classeSurDix({ nom: r.classe, niveau: r.niveau });
    const sur = dix ? " / 10" : " / 20";
    const lignes = r.lignes.length ? r.lignes.map(function (l) {
        return "<tr><td>" + esc(l.matiere) + "</td><td class='c'>" + esc(fcoef(l.coef)) + "</td><td class='c'>" + (l.note == null ? '<span class="doux">—</span>' : "<b>" + esc(fnum(bareme(l.note, dix))) + "</b>") +
            "</td><td class='c'>" + esc(fnum(bareme(l.points, dix))) + "</td></tr>";
    }).join("") : '<tr><td colspan="4" class="vide">Aucune matière pour cette période.</td></tr>';
    const rang = r.rang == null ? "—" : r.rang + (r.rang === 1 ? "er" : "e") + " / " + r.effectif;
    const alerte = r.manquantes ? '<p class="releve-note">⚠️ ' + r.manquantes + " note" + (r.manquantes > 1 ? "s" : "") +
        " pas encore saisie" + (r.manquantes > 1 ? "s" : "") + " : la moyenne est calculée sur les notes déjà enregistrées.</p>" : "";
    const ec = r.ecole || { nom: "ÉTABLISSEMENT SCOLAIRE", adresse: "", tel: "", annee: "" };
    const infosEc = [ec.adresse, ec.tel ? "Tél : " + ec.tel : "", ec.annee ? "Année : " + ec.annee : ""].filter(Boolean).join(" • ");
    return '<div class="releve"><div class="releve-tete"><div class="ecole">' + esc(ec.nom) + '</div>' +
        (infosEc ? '<div class="doux" style="font-size:.82rem;margin-top:2px">' + esc(infosEc) + '</div>' : '') +
        '<h1>RELEVÉ DE NOTES</h1><div class="releve-periode">' + esc(r.session) + "</div></div>" +
        '<div class="releve-id"><div><span>Élève</span><b>' + esc(r.nom + " " + r.prenom) + "</b></div>" +
        "<div><span>Né(e) le</span><b>" + esc(r.naiss || "—") + "</b></div>" +
        "<div><span>Classe</span><b>" + esc(r.classe || "—") + "</b></div>" +
        "<div><span>Effectif</span><b>" + esc(r.effectif) + "</b></div></div>" +
        '<table class="releve-table"><thead><tr><th>Matière</th><th class="c">Coef.</th><th class="c">Note' + sur + '</th><th class="c">Points</th></tr></thead><tbody>' + lignes +
        '</tbody><tfoot><tr><td><b>TOTAL</b></td><td class="c"><b>' + esc(fcoef(r.totalCoefs)) + '</b></td><td></td><td class="c"><b>' + esc(fnum(bareme(r.totalPoints, dix))) + "</b></td></tr></tfoot></table>" +
        '<div class="releve-bilan"><div class="grande"><span>Moyenne générale</span><b class="' + (r.moyenne == null ? "" : r.moyenne >= 10 ? "ok" : "ko") + '">' +
        (r.moyenne == null ? "—" : esc(fnum(bareme(r.moyenne, dix))) + sur) + "</b></div>" +
        "<div><span>Rang</span><b>" + esc(rang) + "</b></div>" +
        "<div><span>Moyenne de la classe</span><b>" + (r.moyClasse == null ? "—" : esc(fnum(bareme(r.moyClasse, dix))) + sur) + "</b></div>" +
        "<div><span>Appréciation</span><b>" + esc(r.appreciation || "—") + "</b></div></div>" +
        (r.absences === undefined ? "" : '<p class="releve-note">Absences : <b>' + esc(r.absences) + "</b> — Retards : <b>" + esc(r.retards) + "</b></p>") + (r.diplome ? '<p class="releve-note"><b>Admis(e) au ' + esc(r.diplome) + "</b></p>" : "") + alerte +
        '<div class="releve-pied"><span>Édité le ' + esc(r.edite) + '</span><span>Le Directeur</span><span>Les parents</span></div></div>';
}

async function pageEleve(q) {
    const d = await api("espaceEleve", { sessionId: q.get("s") });
    const selecteur = d.sessions.length > 1
        ? '<form data-nav="eleve" class="row"><select name="s">' + options(d.sessions, "id", function (s) { return s.nom; }, d.sessionId) +
          '</select><button class="btn primary small" type="submit">Afficher</button></form>' : "";
    const corps = d.releve ? htmlReleve(d.releve) : '<p class="vide">Aucune inscription pour le moment.</p>';
    return '<div class="card releve-card"><div class="row between no-print" style="margin-bottom:14px"><div><h2 style="border:0;padding:0;margin:0">🎓 ' + esc(d.nom) +
        ' — Mon relevé de notes</h2><p class="doux">Consultation sécurisée de vos résultats académiques.</p></div><div class="row">' + selecteur +
        (d.releve ? '<button type="button" class="btn red small" data-click="printReleve">🖨️ Imprimer / PDF</button>' : "") + "</div></div>" + corps + "</div>";
}

/** Admin : relevés d'une classe (liste + impression de tous les relevés, un par page). */
async function pageReleves(q) {
    const d = await api("relevesClasse", { sessionId: q.get("s"), classeId: q.get("c") });
    const filtre = '<div class="card no-print"><h2>📄 Relevés de notes</h2><form data-nav="rel" class="row end">' +
        '<div><label>Période</label><select name="s">' + options(d.sessions, "id", function (x) { return x.nom + (x.statut === "ACTIVE" ? " (actuel)" : ""); }, d.sessionId) + "</select></div>" +
        '<div><label>Classe</label><select name="c" style="min-width:240px"><option value="">-- Choisir la classe --</option>' + optionsClasses(d.classes, d.classeId) + "</select></div>" +
        '<button class="btn primary" type="submit">Afficher</button></form></div>';
    let liste = "", impression = "";
    if (d.classeId) {
        const classe = d.classes.find(function (c) { return String(c.id) === String(d.classeId); });
        const dix = classeSurDix(classe);
        const suite = "&s=" + encodeURIComponent(d.sessionId);
        const lignes = d.releves.length ? d.releves.map(function (r, i) {
            return "<tr><td class='c'>" + (i + 1) + "</td><td><b>🎓 " + esc(r.nom + " " + r.prenom) + "</b></td><td class='c'>" + badgeMoy(r.moyenne, dix) + "</td><td class='c'>" +
                (r.rang == null ? "—" : r.rang + (r.rang === 1 ? "er" : "e")) + "</td><td class='r'><a class='btn blue small' style='text-decoration:none;display:inline-block' href='#/releve?e=" +
                r.eleveId + suite + "'>📄 Voir / imprimer</a></td><td>" + (r.absences === undefined ? "—" :
                '<form data-act="setAbsence" class="inline"><input type="hidden" name="eleve" value="' + esc(r.eleveId) + '"><input type="hidden" name="sessionId" value="' + esc(d.sessionId) + '">' +
                'Abs. <input type="number" name="absences" min="0" max="999" step="1" style="width:65px" value="' + esc(r.absences) + '"> Ret. <input type="number" name="retards" min="0" max="999" step="1" style="width:65px" value="' + esc(r.retards) + '"> ' +
                '<button class="btn green small" type="submit">OK</button></form>') + "</td></tr>";
        }).join("") : '<tr><td colspan="6" class="vide">Aucun élève dans cette classe pour cette période.</td></tr>';
        liste = '<div class="card no-print"><div class="row between" style="margin-bottom:14px"><h2 style="border:0;padding:0;margin:0">🏫 ' + esc(d.classeNom) + " — " + esc(d.sessionNom) + "</h2>" +
            (d.releves.length ? '<button type="button" class="btn red" data-click="printReleve">🖨️ Imprimer tous les relevés (' + d.releves.length + ")</button>" : "") + "</div>" +
            '<div class="table-wrap"><table><thead><tr><th class="c">N°</th><th>Élève</th><th class="c">Moyenne</th><th class="c">Rang</th><th class="r">Relevé</th><th>Absences / retards</th></tr></thead><tbody>' + lignes + "</tbody></table></div></div>";
        impression = d.releves.map(function (r) { return '<div class="print-only print-bloc">' + htmlReleve(r, dix) + "</div>"; }).join("");
    }
    return filtre + liste + impression;
}

/** Admin : relevé d'un seul élève. */
async function pageReleve(q) {
    const d = await api("releve", { eleve: q.get("e"), sessionId: q.get("s") });
    const retour = "#/releves?s=" + encodeURIComponent(d.sessionId) + (d.classeId ? "&c=" + encodeURIComponent(d.classeId) : "");
    let dix;
    if (d.classeId) {
        const liste = await api("relevesClasse", { sessionId: d.sessionId, classeId: d.classeId });
        dix = classeSurDix(liste.classes.find(function (c) { return String(c.id) === String(d.classeId); }));
    }
    return '<div class="row between no-print" style="margin-bottom:14px"><a class="btn" style="text-decoration:none" href="' + esc(retour) + '">← Retour aux relevés</a>' +
        '<button type="button" class="btn red" data-click="printReleve">🖨️ Imprimer / PDF</button></div><div class="card releve-card">' + htmlReleve(d, dix) + "</div>";
}

/** Super admin : gestion des 2 administrateurs. */
async function pageAdmins() {
    const d = await api("adminsList");
    const liste = d.admins.map(function (a) {
        return '<div class="item"><form data-act="updAdmin" class="stack"><input type="hidden" name="id" value="' + a.id + '">' +
            '<div class="row"><input class="grow" name="username" value="' + esc(a.username) + '" required maxlength="50" autocomplete="off">' +
            '<input class="grow" type="password" name="password" placeholder="Nouveau mot de passe (vide = inchangé)" autocomplete="new-password"></div>' +
            '<div class="r"><button class="btn blue small" type="submit">Mettre à jour</button></div></form>' +
            '<form data-act="delAdmin" data-confirm="Supprimer cet administrateur ? Il ne pourra plus se connecter."><input type="hidden" name="id" value="' + a.id +
            '"><button class="btn red small" type="submit">Supprimer</button></form></div>';
    }).join("") || '<p class="doux">Aucun administrateur pour le moment.</p>';
    const ajout = d.admins.length < d.max
        ? '<h3>Ajouter un administrateur</h3><form data-act="addAdmin" data-reset class="stack"><div class="row"><input class="grow" name="username" placeholder="Identifiant" required maxlength="50" autocomplete="off">' +
          '<input class="grow" type="password" name="password" placeholder="Mot de passe (8 car. min.)" required minlength="8" autocomplete="new-password"></div>' +
          '<button class="btn green" type="submit" style="width:100%">Créer l\'administrateur</button></form>'
        : '<p class="doux">Le maximum de ' + d.max + " administrateurs est atteint : supprimez-en un pour en créer un autre.</p>";
    return '<div class="card narrow"><h2>🛡️ Administrateurs</h2>' +
        '<p class="doux">Super admin : <b>' + esc(d.superAdmin) + "</b> (vous). Il a tous les droits et seul il peut gérer les administrateurs. " +
        "Vous pouvez avoir jusqu'à " + d.max + " administrateurs (" + d.admins.length + "/" + d.max + "), qui gèrent classes, élèves, notes et paiements.</p>" +
        "<h3>Administrateurs actuels</h3>" + liste + ajout + "</div>";
}

async function pageClasses() {
    const d = await api("adminData");
    if (d.ecole) S.ecole = d.ecole;
    const ec = d.ecole || { nom: "", adresse: "", tel: "", annee: "2026-2027" };
    const blocEcole = '<div class="card"><h2>🏫 Paramètres de l\'établissement (Bulletins &amp; Reçus)</h2>' +
        '<form data-act="setEcole" class="row end">' +
        '<div class="grow"><label>Nom de l\'école</label><input name="nomEcole" value="' + esc(ec.nom) + '" required maxlength="120" style="width:100%"></div>' +
        '<div class="grow"><label>Adresse / Ville</label><input name="adresseEcole" value="' + esc(ec.adresse) + '" placeholder="Ex : Bamako, Mali" maxlength="150" style="width:100%"></div>' +
        '<div><label>Téléphone</label><input name="telEcole" value="' + esc(ec.tel) + '" placeholder="Ex : +223 70 00 00 00" maxlength="40" style="width:170px"></div>' +
        '<div><label>Année scolaire</label><input name="anneeScolaire" value="' + esc(ec.annee) + '" placeholder="2026-2027" maxlength="30" style="width:120px"></div>' +
        '<button class="btn primary" type="submit">💾 Enregistrer</button></form></div>';
    const sessions = d.sessions.map(function (s) {
        const actions = s.statut === "ACTIVE" ? "" :
            '<form data-act="reactivateSession" class="inline"><input type="hidden" name="id" value="' + s.id + '"><button class="btn small" type="submit">♻️ Réactiver</button></form> ' +
            '<form data-act="delSession" data-confirm="ATTENTION : toutes les notes de cet onglet seront supprimées définitivement. Continuer ?" class="inline"><input type="hidden" name="id" value="' + s.id + '"><button class="btn red small" type="submit">🗑️ Supprimer</button></form>';
        return "<tr><td>" + (s.statut === "ACTIVE" ? '<span class="badge ok">ACTIF ✍️</span>' : '<span class="badge muted">ARCHIVE 🔒</span>') + "</td>" +
            '<td><form data-act="renameSession" class="row"><input type="hidden" name="id" value="' + s.id + '"><input name="nom" value="' + esc(s.nom) + '" required maxlength="60" style="width:190px"><button class="btn primary small" type="submit">💾 Renommer</button></form></td>' +
            "<td class='r'>" + actions + "</td></tr>";
    }).join("");

    const itemClasse = function (c) {
        return '<div class="item row between"><b>' + esc(c.nom) + " (" + esc(c.niveau) + ")</b>" +
            '<form data-act="delClasse" data-confirm="Supprimer cette classe supprimera aussi ses inscriptions, cours et notes. Continuer ?"><input type="hidden" name="id" value="' + c.id +
            '"><button class="btn red small" type="submit">Supprimer</button></form></div>';
    };
    const classes = sectionsClasses(d.classes, itemClasse, '<p class="doux">Aucune classe.</p>');

    const cours = d.cours.map(function (c) {
        return '<div class="item"><form data-act="updCours" class="row"><input type="hidden" name="id" value="' + c.id + '">' +
            '<div class="grow doux"><b>' + esc(c.classe) + "</b><br>Prof : " + esc(c.prof) + "</div>" +
            '<input name="matiere" value="' + esc(c.matiere) + '" required maxlength="100" style="width:150px">' +
            '<input type="number" name="coef" value="' + esc(c.coef) + '" min="1" max="20" required style="width:70px" title="Coefficient">' +
            '<button class="btn blue small" type="submit">💾</button></form>' +
            '<form data-act="delCours" data-confirm="Supprimer ce cours et toutes ses notes ?" class="r"><input type="hidden" name="id" value="' + c.id +
            '"><button class="btn red small" type="submit">Supprimer le cours</button></form></div>';
    }).join("") || '<p class="doux">Aucun cours.</p>';

    const profs = d.enseignants.map(function (e) {
        return '<div class="item"><form data-act="updEns" class="stack"><input type="hidden" name="id" value="' + e.id + '">' +
            '<div class="row"><input class="grow" name="nom" value="' + esc(e.nom) + '" required><input class="grow" name="prenom" value="' + esc(e.prenom) + '" required></div>' +
            '<div class="row"><input class="grow" name="matiere" value="' + esc(e.matiere) + '" required><input class="grow" name="username" value="' + esc(e.username) + '" required></div>' +
            '<input type="password" name="password" placeholder="Nouveau mot de passe (vide = inchangé)" autocomplete="new-password">' +
            '<div class="r"><button class="btn blue small" type="submit">Mettre à jour</button></div></form>' +
            '<form data-act="delEns" data-confirm="Supprimer cet enseignant ?"><input type="hidden" name="id" value="' + e.id +
            '"><button class="btn red small" type="submit">Supprimer</button></form></div>';
    }).join("") || '<p class="doux">Aucun enseignant.</p>';

    return blocEcole + '<div class="card"><h2>📂 Onglets (mois / trimestres)</h2>' +
        '<form data-act="newSession" data-reset class="row end item"><div class="grow"><label>➕ Créer un nouvel onglet</label><input name="nom" placeholder="Ex : Août 2026, Trimestre 2…" required maxlength="60" style="width:100%"></div>' +
        '<button class="btn amber" type="submit">Initialiser (reconduit élèves &amp; comptes)</button></form>' +
        '<div class="table-wrap"><table><thead><tr><th>Statut</th><th>Nom du dossier</th><th class="r">Actions</th></tr></thead><tbody>' + sessions + "</tbody></table></div></div>" +
        '<div class="grid2"><div class="card"><h2>🏫 Gérer les classes</h2>' +
        '<form data-act="addClasse" data-reset class="stack"><div><label>Nom de la classe</label><input name="nom" required maxlength="100" placeholder="Ex : Licence 3 Génie Civil"></div>' +
        '<div><label>Niveau</label><input name="niveau" required maxlength="20" list="niveauxListe" placeholder="Ex : L3, Jardin, 5ème année"></div>' +
        '<datalist id="niveauxListe">' + NIVEAUX_FONDA.map(function (n) { return '<option value="' + esc(n) + '">'; }).join("") + '</datalist>' +
        '<button class="btn amber" type="button" data-click="creerFonda" style="width:100%">🧒 Créer d\'un coup Jardin → 9ème année</button>' +
        '<button class="btn primary" type="submit" style="width:100%">Créer la classe</button></form>' +
        "<h3>Classes existantes</h3>" + classes + "<h3>📚 Cours et coefficients</h3><div class='scroll'>" + cours + "</div></div>" +
        '<div class="card"><h2>👨‍🏫 Gérer les professeurs &amp; cours</h2>' +
        '<form data-act="addEns" data-reset class="stack"><div class="row"><input class="grow" name="nom" placeholder="Nom" required><input class="grow" name="prenom" placeholder="Prénom" required></div>' +
        '<input name="matiere" placeholder="Matière principale" required><div class="row"><input class="grow" name="username" placeholder="Identifiant" required>' +
        '<input class="grow" type="password" name="password" placeholder="Mot de passe (8 car. min.)" required minlength="8" autocomplete="new-password"></div>' +
        '<button class="btn green" type="submit" style="width:100%">Enregistrer l\'enseignant</button></form>' +
        "<h3>Professeurs actuels</h3><div class='scroll'>" + profs + "</div>" +
        '<h3>Assigner un cours à une classe</h3><form data-act="addCours" data-reset class="stack">' +
        '<select name="classe" required><option value="">-- Choisir la classe --</option>' + options(d.classes, "id", function (c) { return c.nom; }) + "</select>" +
        '<select name="ens" required><option value="">-- Choisir l\'enseignant --</option>' + options(d.enseignants, "id", function (e) { return e.prenom + " " + e.nom + " (" + e.matiere + ")"; }) + "</select>" +
        '<input name="matiere" placeholder="Intitulé du cours" required maxlength="100"><input type="number" name="coef" value="1" min="1" max="20" required>' +
        '<button class="btn blue" type="submit" style="width:100%">Lier le cours</button></form></div></div>';
}

async function pageEleves() {
    const d = await api("elevesList");
    const carte = function (e) {
        return '<div class="item stack carte-eleve" data-recherche="' + esc(normaliser(e.nom + " " + e.prenom + " " + e.prenom + " " + e.nom + " " + e.username + " " + e.classeNom)) +
            '"><form data-act="updEleve" class="row"><input type="hidden" name="id" value="' + e.id + '">' +
            '<input name="nom" value="' + esc(e.nom) + '" required maxlength="100" style="width:130px;text-transform:uppercase;font-weight:700">' +
            '<input name="prenom" value="' + esc(e.prenom) + '" required maxlength="100" style="width:160px">' +
            '<input name="naiss" value="' + esc(e.naiss) + '" placeholder="JJ/MM/AAAA" maxlength="10" style="width:115px">' +
            '<input name="telParent" value="' + esc(e.telParent || "") + '" placeholder="Tél. Parent" maxlength="25" style="width:130px">' +
            '<select name="classe" required>' + optionsClasses(d.classes, e.classe) + "</select>" +
            '<button class="btn blue small" type="submit">💾 Modifier</button></form>' +
            '<div class="row between end"><form data-act="setCompteEleve" class="row end grow"><input type="hidden" name="id" value="' + e.id + '">' +
            '<div class="grow"><label>🔑 Identifiant</label><input name="username" value="' + esc(e.username) + '" required maxlength="50" placeholder="ex : jdupont" style="width:100%"></div>' +
            '<div class="grow"><label>Mot de passe temporaire</label><input type="password" name="password" required minlength="8" placeholder="8 caractères min." autocomplete="new-password" style="width:100%"></div>' +
            '<button class="btn green small" type="submit">Créer / modifier le compte</button></form>' +
            '<form data-act="delEleve" data-confirm="Supprimer cet élève (toutes sessions, notes et compte) ?"><input type="hidden" name="id" value="' + e.id +
            '"><button class="btn red small" type="submit">🗑️ Supprimer</button></form></div></div>';
    };

    // Une liste déroulante par classe : un clic sur le nom de la classe affiche ses élèves.
    const parClasse = {};
    d.eleves.forEach(function (e) { (parClasse[e.classe] = parClasse[e.classe] || []).push(e); });
    const blocClasse = function (c) {
        const liste = parClasse[c.id] || [];
        return '<details class="classe-bloc" data-classe="' + esc(c.id) + '"' + (S.ouvertes.has(String(c.id)) ? " open" : "") + ">" +
            '<summary><span class="grow">🏫 ' + esc(c.nom) + '</span><span class="badge muted">' + liste.length + " élève" + (liste.length > 1 ? "s" : "") + "</span></summary>" +
            '<div class="contenu">' + (liste.map(carte).join("") || '<p class="vide">Aucun élève dans cette classe.</p>') + "</div></details>";
    };
    const lignes = sectionsClasses(d.classes, blocClasse, '<p class="vide">Aucune classe : créez-en une dans « Structure, Profs &amp; Sessions ».</p>');

    const barre = '<div class="row" style="margin-bottom:12px"><input type="search" id="rechercheEleve" class="grow" autocomplete="off" value="' + esc(S.recherche || "") +
        '" placeholder="🔍 Chercher un élève (nom, prénom ou identifiant)…"><span id="resultatRecherche" class="doux"></span></div>' +
        '<div class="row between" style="margin-bottom:12px"><div class="row">' +
        '<button type="button" class="btn blue small" data-click="reload">🔄 Recharger la liste</button>' +
        '<button type="button" class="btn small" data-click="ouvrirTout">Tout ouvrir</button>' +
        '<button type="button" class="btn small" data-click="fermerTout">Tout fermer</button></div>' +
        '<span class="doux">' + d.eleves.length + " élève" + (d.eleves.length > 1 ? "s" : "") + " au total</span></div>";

    // Un bloc d'impression par classe (une classe = une page ; numérotation recommencée).
    const impression = d.classes.map(function (c) {
        const liste = d.eleves.filter(function (e) { return e.classe === c.id; });
        if (!liste.length) return "";
        return '<div class="print-only print-bloc" data-classe="' + esc(c.id) + '"><h1>LISTE DES ÉLÈVES - ' + esc(c.nom.toUpperCase()) +
            "</h1><p class='print-sous'>" + esc(d.sessionNom) + " — " + liste.length + " élève" + (liste.length > 1 ? "s" : "") + "</p>" +
            "<table><thead><tr><th>N°</th><th>Nom et prénom</th><th>Date de naissance</th></tr></thead><tbody>" +
            liste.map(function (e, i) {
                return "<tr><td>" + (i + 1) + "</td><td>" + esc(e.nom + " " + e.prenom) + "</td><td>" + esc(e.naiss || "-") + "</td></tr>";
            }).join("") + "</tbody></table></div>";
    }).join("");

    return '<div class="card no-print"><div class="row between" style="margin-bottom:14px"><h2 style="border:0;padding:0;margin:0">👥 Élèves — ' + esc(d.sessionNom) + "</h2>" +
        '<div class="row"><select id="imprClasse" title="Classe à imprimer"><option value="">Toutes les classes (1 page par classe)</option>' +
        optionsClasses(d.classes) + "</select>" +
        '<button type="button" class="btn red small" data-click="print">🖨️ Imprimer / PDF</button></div></div>' +
        '<form data-act="addEleve" data-reset class="row end item"><div><label>Nom</label><input name="nom" required maxlength="100" style="width:130px;text-transform:uppercase"></div>' +
        '<div><label>Prénom</label><input name="prenom" required maxlength="100" style="width:150px"></div>' +
        '<div><label>Date de naissance</label><input name="naiss" placeholder="JJ/MM/AAAA" maxlength="10" style="width:115px"></div>' +
        '<div><label>Tél. Parent (WhatsApp)</label><input name="telParent" placeholder="Ex : 70000000" maxlength="25" style="width:135px"></div>' +
        '<div><label>Classe</label><select name="classe" required><option value="">-- Choisir --</option>' + optionsClasses(d.classes) + "</select></div>" +
        '<button class="btn amber" type="submit">➕ Inscrire l\'élève</button></form>' + barre + lignes + "</div>" + impression;
}

const STATUTS_PAIE = [
    { v: "PAYE", l: "✅ Payé" },
    { v: "PARTIEL", l: "🟠 Partiel" },
    { v: "IMPAYE", l: "❌ Impayé" }
];

async function pagePaiements(q) {
    const mois = /^\d{4}-\d{2}$/.test(q.get("m") || "") ? q.get("m") : moisCourant();
    const classeId = q.get("c") || "";
    const frais = q.get("f") || "";
    const res = await Promise.all([api("elevesList"), api("paiementsMois", { mois: mois })]);
    const d = res[0];
    const parEleve = {};
    (res[1].paiements || []).forEach(function (p) { parEleve[String(p.eleve)] = p; });

    const classes = separerClasses(d.classes).fonda;
    const visibles = classes.filter(function (c) { return !classeId || String(c.id) === classeId; });

    // Statistiques du mois sur les classes affichées
    let nbPaye = 0, nbPartiel = 0, nbImpaye = 0, total = 0;
    if (d.ecole) S.ecole = d.ecole;
    const ecPaie = d.ecole || S.ecole || { nom: "ÉTABLISSEMENT SCOLAIRE", adresse: "", tel: "", annee: "" };
    const ligne = function (e) {
        const p = parEleve[String(e.id)] || {};
        const statut = p.statut || "IMPAYE";
        if (statut === "PAYE") nbPaye++; else if (statut === "PARTIEL") nbPartiel++; else nbImpaye++;
        total += Number(p.montant || 0);
        const badge = statut === "PAYE" ? '<span class="badge ok">Payé</span>'
            : statut === "PARTIEL" ? '<span class="badge" style="background:#fef3c7;color:#92400e">Partiel</span>'
            : '<span class="badge ko">Impayé</span>';
        const montant = p.montant != null && p.montant !== "" ? p.montant : (statut === "IMPAYE" ? frais : "");
        const telClean = String(e.telParent || "").replace(/[^0-9]/g, "");
        const telWa = telClean.length === 8 ? "223" + telClean : telClean;
        const msgWa = statut === "PAYE"
            ? "Bonjour, nous confirmons la réception du paiement de la scolarité de " + e.prenom + " " + e.nom + " (" + e.classeNom + ") pour le mois de " + moisEnLettres(mois) + " (" + fcfa(p.montant || 0) + "). Cordialement, " + ecPaie.nom + "."
            : "Bonjour, sauf erreur de notre part, la scolarité de " + e.prenom + " " + e.nom + " (" + e.classeNom + ") pour le mois de " + moisEnLettres(mois) + " reste en attente de règlement. Merci de régulariser auprès de l'administration. Cordialement, " + ecPaie.nom + ".";
        const btnWa = telWa
            ? '<a class="btn small" style="background:#16a34a;color:#fff;text-decoration:none" target="_blank" rel="noopener" href="https://wa.me/' + esc(telWa) + '?text=' + encodeURIComponent(msgWa) + '">💬 WhatsApp</a>'
            : "";
        const btnRecu = (statut === "PAYE" || statut === "PARTIEL")
            ? '<button type="button" class="btn blue small" data-click="recu" data-recu="' + esc(p.recu || "REC-00001") + '" data-eleve="' + esc(e.nom + " " + e.prenom) + '" data-classe="' + esc(e.classeNom) + '" data-mois="' + esc(moisEnLettres(mois)) + '" data-montant="' + esc(p.montant || 0) + '" data-statut="' + esc(statut) + '" data-date="' + esc(p.date || "") + '">🧾 Reçu</button>'
            : "";
        return '<form data-act="setPaiement" class="row end item"><input type="hidden" name="eleve" value="' + esc(e.id) + '"><input type="hidden" name="mois" value="' + esc(mois) + '">' +
            '<div class="grow"><b>' + esc(e.nom) + " " + esc(e.prenom) + "</b>" + (e.telParent ? ' <span class="doux">(' + esc(e.telParent) + ')</span>' : '') + "<br>" + badge + "</div>" +
            '<div><label>Montant payé</label><input type="number" name="montant" min="0" step="any" value="' + esc(montant) + '" style="width:115px"></div>' +
            '<div><label>Date de paiement</label><input type="date" name="date" value="' + esc(p.date || "") + '"></div>' +
            '<div><label>Statut</label><select name="statut">' + STATUTS_PAIE.map(function (s) {
                return '<option value="' + s.v + '"' + (s.v === statut ? " selected" : "") + ">" + s.l + "</option>";
            }).join("") + "</select></div>" +
            '<button class="btn green small" type="submit">💾 Enregistrer</button>' + btnRecu + btnWa + '</form>';
    };
    const blocs = visibles.map(function (c) {
        const liste = d.eleves.filter(function (e) { return e.classe === c.id; });
        return '<div class="card"><h2>🏫 ' + esc(c.nom) + ' <span class="doux">(' + liste.length + " élève" + (liste.length > 1 ? "s" : "") + ")</span></h2>" +
            (liste.map(ligne).join("") || '<p class="vide">Aucun élève dans cette classe.</p>') + "</div>";
    }).join("") || '<div class="card"><p class="vide">Aucune classe Jardin à 9ème année. Créez-les dans « Structure, Profs &amp; Sessions ».</p></div>';

    const filtre = '<div class="card no-print"><h2>💰 Paiements — ' + esc(moisEnLettres(mois)) + "</h2>" +
        '<form data-nav="paie" class="row end"><div><label>Mois</label><input type="month" name="m" value="' + esc(mois) + '" required></div>' +
        '<div><label>Classe</label><select name="c"><option value="">Toutes (Jardin → 9ème)</option>' + options(classes, "id", function (c) { return c.nom; }, classeId) + "</select></div>" +
        '<div><label>Montant mensuel par défaut</label><input type="number" name="f" min="0" step="any" value="' + esc(frais) + '" placeholder="Ex : 25000" style="width:170px"></div>' +
        '<button class="btn primary" type="submit">Afficher</button></form>' +
        '<p class="doux" style="margin-top:10px">Le montant par défaut pré-remplit les élèves impayés. Si vous choisissez « Payé » sans date, la date du jour est enregistrée.</p></div>';

    const stats = '<div class="grid3"><div class="card stat"><div class="lib">Payé</div><div class="val ok">' + nbPaye + '</div></div>' +
        '<div class="card stat"><div class="lib">Partiel / Impayé</div><div class="val" style="color:var(--ko)">' + nbPartiel + " / " + nbImpaye + "</div></div>" +
        '<div class="card stat"><div class="lib">Total encaissé (ce mois)</div><div class="val">' + esc(fcfa(total)) + "</div></div></div>";

    return filtre + stats + blocs;
}

// ---------------------------------------------------------------------
// Événements (délégation) : formulaires, clics, saisie
// ---------------------------------------------------------------------
ROOT.addEventListener("submit", async function (ev) {
    const f = ev.target;
    if (!(f instanceof HTMLFormElement)) return;
    ev.preventDefault();

    if (f.dataset.nav) {                                   // navigation (liste déroulante)
        const v = new FormData(f);
        if (f.dataset.nav === "dash") {
            const c = v.get("c");
            location.hash = "#/?s=" + encodeURIComponent(f.dataset.s || "") + (c ? "&c=" + encodeURIComponent(c) : "");
        } else if (f.dataset.nav === "paie") {
            const cible = "#/paiements?m=" + encodeURIComponent(v.get("m") || "") + "&c=" + encodeURIComponent(v.get("c") || "") + "&f=" + encodeURIComponent(v.get("f") || "");
            if (location.hash === cible) render(); else location.hash = cible;   // même adresse : pas d'événement hashchange
        } else if (f.dataset.nav === "pa") {
            const cible = "#/passage?c=" + encodeURIComponent(v.get("c") || "") + "&d=" + encodeURIComponent(v.get("d") || "");
            if (location.hash === cible) render(); else location.hash = cible;
        } else if (f.dataset.nav === "an") {
            const cible = "#/annuel?c=" + encodeURIComponent(v.get("c") || "");
            if (location.hash === cible) render(); else location.hash = cible;
        } else if (f.dataset.nav === "rel") {
            const cible = "#/releves?s=" + encodeURIComponent(v.get("s") || "") + "&c=" + encodeURIComponent(v.get("c") || "");
            if (location.hash === cible) render(); else location.hash = cible;
        } else {
            location.hash = "#/?s=" + encodeURIComponent(v.get("s") || "");
        }
        return;
    }

    const act = f.dataset.act;
    if (!act) return;
    if (f.dataset.confirm && !confirm(f.dataset.confirm)) return;
    const params = Object.fromEntries(new FormData(f));
    if (params.surDix) {          // note saisie sur /10 : envoyée au serveur sur /20
        if (params.valeur !== "") params.valeur = String(Math.round(Number(params.valeur) * 200) / 100);
        delete params.surDix;
    }
    const bouton = f.querySelector("button[type=submit]");
    if (bouton) bouton.disabled = true;
    try {
        const res = await api(act, params);
        if (act === "login") {
            S.token = res.token;
            S.user = { role: res.role, id: res.id, username: res.username };
            sessionStorage.setItem("gs_token", S.token);
            sessionStorage.setItem("gs_user", JSON.stringify(S.user));
            flash("Connexion réussie.");
            location.hash = "#/";
        } else {
            flash(res.msg || "Enregistré.");
        }
        if (f.hasAttribute("data-reset")) f.reset();
    } catch (e) {
        flash(e.message, "error");
    }
    render();
});

ROOT.addEventListener("click", async function (ev) {
    const b = ev.target.closest("[data-click]");
    if (!b) return;
    if (b.dataset.click === "print") imprimerClasse();
    if (b.dataset.click === "recu") imprimerRecu(b.dataset);
    if (b.dataset.click === "printReleve" || b.dataset.click === "printAnnuel") window.print();
    if (b.dataset.click === "csvAnnuel" && S.annuel) telechargerCsv("moyennes_annuelles", S.annuel);
    if (b.dataset.click === "sauvegarde") sauvegarder(b);
    if (b.dataset.click === "reload") { flash("Liste actualisée."); render(); }
    if (b.dataset.click === "ouvrirTout" || b.dataset.click === "fermerTout") {
        const ouvrir = b.dataset.click === "ouvrirTout";
        ROOT.querySelectorAll("details.classe-bloc").forEach(function (x) { x.open = ouvrir; });
    }
    if (b.dataset.click === "creerFonda") {
        if (!confirm("Créer les classes Jardin, 1ère à 9ème année (celles qui existent déjà seront ignorées) ?")) return;
        b.disabled = true;
        try {
            const d = await api("adminData");
            const existantes = d.classes.filter(estFondamental).map(function (c) { return ordreFonda(c); });
            let n = 0;
            for (let i = 0; i < NIVEAUX_FONDA.length; i++) {
                if (existantes.indexOf(i) >= 0) continue;
                await api("addClasse", { nom: NIVEAUX_FONDA[i], niveau: NIVEAUX_FONDA[i] });
                n++;
            }
            flash(n ? n + " classe" + (n > 1 ? "s" : "") + " créée" + (n > 1 ? "s" : "") + "." : "Toutes les classes existent déjà.");
        } catch (e) {
            flash(e.message, "error");
        }
        render();
    }
    if (b.dataset.click === "logout") {
        try { await api("logout"); } catch (e) { /* on se déconnecte quand même */ }
        viderSession();
        flash("Vous avez été déconnecté.");
        location.hash = "#/login";
        render();
    }
});

// Mémorise les classes dépliées (l'événement "toggle" ne remonte pas : on l'écoute en capture).
ROOT.addEventListener("toggle", function (ev) {
    const x = ev.target;
    if (!x.classList || !x.classList.contains("classe-bloc")) return;
    if (x.dataset.auto === "1") return;   // ouverture automatique due à la recherche : à ne pas mémoriser
    if (x.open) S.ouvertes.add(x.dataset.classe); else S.ouvertes.delete(x.dataset.classe);
    try { sessionStorage.setItem("gs_ouvertes", JSON.stringify(Array.from(S.ouvertes))); } catch (e) { /* facultatif */ }
}, true);

/** Imprime la classe choisie dans la liste (ou toutes, une par page). */
function imprimerClasse() {
    const sel = document.getElementById("imprClasse");
    const choix = sel ? sel.value : "";
    const blocs = Array.prototype.slice.call(ROOT.querySelectorAll(".print-bloc"));
    const visibles = blocs.filter(function (b) { return !choix || b.dataset.classe === choix; });
    if (!visibles.length) { alert("Aucun élève à imprimer dans cette classe."); return; }
    blocs.forEach(function (b) { b.classList.toggle("no-print", visibles.indexOf(b) < 0); });
    const nettoyer = function () {
        blocs.forEach(function (b) { b.classList.remove("no-print"); });
        window.removeEventListener("afterprint", nettoyer);
    };
    window.addEventListener("afterprint", nettoyer);
    window.print();
}

// Une saisie non enregistrée ne doit jamais être effacée par un rafraîchissement automatique.
ROOT.addEventListener("input", function (ev) {
    if (ev.target.id === "rechercheEleve") { filtrerEleves(); return; }
    ev.target.dataset.dirty = "1";
});

// Rafraîchissement automatique toutes les 30 s sur les pages de consultation / saisie des notes.
setInterval(function () {
    if (!S.token || document.hidden) return;
    const a = document.activeElement;
    if (a && ["INPUT", "SELECT", "TEXTAREA"].indexOf(a.tagName) >= 0) return;
    if (ROOT.querySelector("[data-dirty]")) return;
    if (route().path === "/") render();
}, 30000);

window.addEventListener("hashchange", render);
render();

/** Génère et imprime un reçu de paiement officiel format A5/ticket. */
function imprimerRecu(info) {
    const ec = S.ecole || { nom: "ÉTABLISSEMENT SCOLAIRE", adresse: "", tel: "", annee: "" };
    const w = window.open("", "_blank", "width=650,height=700");
    if (!w) { alert("Autorisez les fenêtres pop-up pour imprimer le reçu."); return; }
    const libStatut = info.statut === "PAYE" ? "PAYÉ INTÉGRALEMENT" : "PAIEMENT PARTIEL";
    w.document.write('<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><title>Reçu ' + esc(info.recu) + '</title>' +
        '<style>body{font-family:system-ui,sans-serif;padding:24px;color:#0f172a;max-width:540px;margin:auto}' +
        '.box{border:2px solid #1e293b;border-radius:10px;padding:20px}' +
        '.tete{text-align:center;border-bottom:2px dashed #94a3b8;padding-bottom:12px;margin-bottom:16px}' +
        '.tete h1{margin:4px 0;font-size:18px;text-transform:uppercase}.tete p{margin:2px 0;font-size:12px;color:#475569}' +
        '.num{display:flex;justify-content:space-between;font-weight:700;background:#f1f5f9;padding:8px 12px;border-radius:6px;margin-bottom:14px;font-size:13px}' +
        '.lig{display:flex;justify-content:space-between;padding:7px 0;border-bottom:1px solid #e2e8f0;font-size:14px}' +
        '.total{margin-top:14px;padding:12px;background:#ecfdf5;border:1px solid #a7f3d0;border-radius:8px;text-align:center;font-size:18px;font-weight:800;color:#065f46}' +
        '.pied{display:flex;justify-content:space-between;margin-top:36px;font-size:12px;color:#475569}' +
        '.pied span{border-top:1px solid #94a3b8;padding-top:4px;min-width:140px;text-align:center}' +
        '@media print{body{padding:0}}</style></head><body><div class="box">' +
        '<div class="tete"><h1>' + esc(ec.nom) + '</h1>' +
        (ec.adresse || ec.tel ? '<p>' + esc([ec.adresse, ec.tel].filter(Boolean).join(" • ")) + '</p>' : '') +
        (ec.annee ? '<p>Année scolaire : ' + esc(ec.annee) + '</p>' : '') +
        '<h2 style="margin:10px 0 0;font-size:15px;letter-spacing:.08em">REÇU DE PAIEMENT SCOLARITÉ</h2></div>' +
        '<div class="num"><span>N° : ' + esc(info.recu) + '</span><span>Date : ' + esc(info.date || "—") + '</span></div>' +
        '<div class="lig"><span>Élève :</span><b>' + esc(info.eleve) + '</b></div>' +
        '<div class="lig"><span>Classe :</span><b>' + esc(info.classe) + '</b></div>' +
        '<div class="lig"><span>Période / Mois :</span><b>' + esc(info.mois) + '</b></div>' +
        '<div class="lig"><span>Statut :</span><b>' + esc(libStatut) + '</b></div>' +
        '<div class="total">Montant versé : ' + esc(fcfa(info.montant)) + '</div>' +
        '<div class="pied"><span>Signature Parent / Élève</span><span>Cachet &amp; Signature Comptable</span></div>' +
        '</div><script>window.onload=function(){window.print();};<\/script></body></html>');
    w.document.close();
}

// ---------------------------------------------------------------------
// Moyenne annuelle et export
// ---------------------------------------------------------------------
async function pageAnnuel(q) {
    const base = await api("relevesClasse", { sessionId: null, classeId: q.get("c") });
    let html = '<div class="card no-print"><h2>📊 Moyenne annuelle</h2><form data-nav="an" class="row end"><div><label>Classe</label><select name="c" style="min-width:240px"><option value="">-- Choisir la classe --</option>' +
        optionsClasses(base.classes, base.classeId) + '</select></div><button class="btn primary" type="submit">Afficher</button></form></div>' +
        '<div class="card no-print"><h2>💾 Sauvegarde</h2><p class="doux">Toutes les notes de toutes les classes et périodes, dans un fichier Excel avec une feuille par classe.</p>' +
        '<button type="button" class="btn blue" data-click="sauvegarde">Télécharger la sauvegarde</button></div>';
    const adm = await api("adminData", {});
    const choix = function (liste, texte) {
        return liste.map(function (x) { return '<option value="' + esc(x.id) + '">' + esc(texte(x)) + "</option>"; }).join("");
    };
    html += '<div class="card no-print"><h2>👨‍🏫 Affecter un enseignant à une matière</h2><form data-act="setProfCours" class="row end">' +
        '<div><label>Matière</label><select name="id">' + choix(adm.cours, function (c) { return c.classe + " — " + c.matiere + " (" + c.prof + ")"; }) + '</select></div>' +
        '<div><label>Enseignant</label><select name="ens">' + choix(adm.enseignants, function (e) { return e.prenom + " " + e.nom; }) + '</select></div>' +
        '<button class="btn green" type="submit">Affecter</button></form></div>';
    S.annuel = null;
    if (!q.get("c")) return html;

    const classe = base.classes.find(function (c) { return String(c.id) === String(base.classeId); });
    const dix = classeSurDix(classe), sur = dix ? 10 : 20;
    const periodes = await Promise.all(base.sessions.map(function (x) {
        return api("relevesClasse", { sessionId: x.id, classeId: base.classeId });
    }));
    const eleves = new Map();
    periodes.forEach(function (p, i) {
        p.releves.forEach(function (x) {
            if (!eleves.has(x.eleveId)) eleves.set(x.eleveId, { nom: x.nom + " " + x.prenom, moys: base.sessions.map(function () { return null; }) });
            eleves.get(x.eleveId).moys[i] = x.moyenne;
        });
    });
    const liste = Array.from(eleves.values());
    liste.forEach(function (e) {
        const n = e.moys.filter(function (m) { return m != null; }).map(Number);
        e.an = n.length ? Math.round(n.reduce(function (a, b) { return a + b; }, 0) / n.length * 100) / 100 : null;
    });
    liste.sort(function (a, b) { return (b.an == null ? -1 : b.an) - (a.an == null ? -1 : a.an); });
    liste.forEach(function (e, i) {
        e.rang = e.an == null ? null : i && liste[i - 1].an === e.an ? liste[i - 1].rang : i + 1;
    });
    const val = function (m) { return m == null ? "—" : fnum(bareme(m, dix)); };
    const titres = ["Rang", "Élève"].concat(base.sessions.map(function (x) { return x.nom; }), ["Annuelle /" + sur, "Résultat"]);
    const lignes = liste.map(function (e) {
        return [e.rang == null ? "—" : e.rang, e.nom].concat(e.moys.map(val), [val(e.an), examenDe(classe.nom) ? "Examen " + examenDe(classe.nom) : e.an == null ? "—" : e.an >= 10 ? "Admis(e)" : "Non admis(e)"]);
    });
    S.annuel = [titres].concat(lignes);
    const tr = function (cellules, t) { return "<tr>" + cellules.map(function (c) { return "<" + t + ">" + esc(c) + "</" + t + ">"; }).join("") + "</tr>"; };
    return html + '<div class="card"><h2>' + esc(classe.nom) + " — moyennes sur /" + sur + '</h2><div class="table-wrap"><table><thead>' + tr(titres, "th") + "</thead><tbody>" +
        lignes.map(function (l) { return tr(l, "td"); }).join("") + '</tbody></table></div><p class="doux">Moyenne simple des périodes qui ont des notes. « Admis(e) » à partir de ' + sur / 2 + '.</p>' +
        '<div class="row no-print"><button type="button" class="btn green" data-click="csvAnnuel">Exporter (Excel)</button><button type="button" class="btn red" data-click="printAnnuel">Imprimer / PDF</button></div></div>';
}

function telechargerCsv(nom, lignes) {
    const texte = lignes.map(function (l) {
        return l.map(function (v) {
            let t = String(v == null ? "" : v);
            if (/^[=+\-@]/.test(t)) t = "'" + t;          // empêche Excel d'exécuter une formule
            return '"' + t.replace(/"/g, '""') + '"';
        }).join(";");
    }).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + texte], { type: "text/csv;charset=utf-8" }));
    a.download = nom + "_" + new Date().toISOString().slice(0, 10) + ".csv";
    a.click();
    URL.revokeObjectURL(a.href);
}

function chargerExcel() {
    return new Promise(function (ok, ko) {
        if (window.XLSX) return ok();
        const sc = document.createElement("script");
        sc.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
        sc.onload = ok;
        sc.onerror = function () { sc.remove(); ko(new Error("vérifiez la connexion Internet")); };
        document.head.appendChild(sc);
    });
}

/** Nom d'onglet accepté par Excel : 31 caractères, sans \ / ? * [ ] : et sans doublon. */
function nomFeuille(nom, pris) {
    const net = String(nom).replace(/[\\\/?*\[\]:]/g, "-").slice(0, 31) || "Classe";
    let n = net;
    for (let i = 2; pris.indexOf(n.toLowerCase()) >= 0; i++) n = net.slice(0, 27) + " " + i;
    pris.push(n.toLowerCase());
    return n;
}

async function sauvegarder(bouton) {
    bouton.disabled = true;
    bouton.textContent = "Préparation…";
    try {
        await chargerExcel();
        const base = await api("relevesClasse", { sessionId: null, classeId: null });
        const livre = XLSX.utils.book_new(), pris = [];
        for (const c of base.classes) {
            bouton.textContent = "Préparation : " + c.nom + "…";
            const dix = classeSurDix(c), periodes = [], matieres = new Map();
            for (const session of base.sessions.slice().reverse()) {
                const d = await api("relevesClasse", { sessionId: session.id, classeId: c.id });
                periodes.push({ nom: session.nom, releves: d.releves });
                d.releves.forEach(function (x) { x.lignes.forEach(function (l) { matieres.set(l.matiere, l.coef); }); });
            }
            const noms = Array.from(matieres.keys()).sort();
            const nb = function (v) { return v == null ? "" : Number(bareme(v, dix)); };
            const lignes = [
                [c.nom + " — notes et moyennes sur /" + (dix ? 10 : 20)],
                ["Période", "Nom", "Prénom", "Naissance"].concat(noms.map(function (m) { return m + " (coef " + fcoef(matieres.get(m)) + ")"; }), ["Moyenne", "Rang"])
            ];
            periodes.forEach(function (p) {
                p.releves.forEach(function (x) {
                    const notes = new Map(x.lignes.map(function (l) { return [l.matiere, l.note]; }));
                    lignes.push([p.nom, x.nom, x.prenom, x.naiss].concat(noms.map(function (m) { return nb(notes.get(m)); }), [nb(x.moyenne), x.rang == null ? "" : x.rang]));
                });
            });
            if (lignes.length === 2) lignes.push(["Aucun élève dans cette classe."]);
            const feuille = XLSX.utils.aoa_to_sheet(lignes);
            feuille["!cols"] = lignes[1].map(function (t, i) { return { wch: i < 3 ? 20 : Math.max(12, t.length + 2) }; });
            XLSX.utils.book_append_sheet(livre, feuille, nomFeuille(c.nom, pris));
        }
        XLSX.writeFile(livre, "sauvegarde_notes_" + new Date().toISOString().slice(0, 10) + ".xlsx");
        bouton.textContent = "Sauvegarde téléchargée";
    } catch (e) {
        bouton.textContent = "Échec : " + e.message;
    }
    bouton.disabled = false;
}

// ---------------------------------------------------------------------
// Passage en classe supérieure
// ---------------------------------------------------------------------
async function pagePassage(q) {
    const base = await api("relevesClasse", { sessionId: null, classeId: q.get("c") });
    const anciennes = base.sessions.filter(function (x) { return x.id !== base.sessionId; }).sort(function (a, b) { return a.id - b.id; });
    const depuis = Number(q.get("d")) || (anciennes.length ? anciennes[0].id : 0);
    let html = '<div class="card"><h2>🎓 Passage en classe supérieure</h2><p class="doux">1. Créez d\'abord la première période de la nouvelle année. 2. Commencez par les classes les plus élevées.</p>' +
        '<form data-nav="pa" class="row end"><div><label>Classe actuelle</label><select name="c">' + optionsClasses(base.classes, base.classeId) + '</select></div>' +
        '<div><label>Année terminée : depuis la période</label><select name="d">' + anciennes.map(function (x) {
            return '<option value="' + x.id + '"' + (x.id === depuis ? " selected" : "") + ">" + esc(x.nom) + "</option>";
        }).join("") + '</select></div><button class="btn primary" type="submit">Afficher</button></form></div>';
    if (!q.get("c")) return html;

    const classe = base.classes.find(function (c) { return String(c.id) === String(base.classeId); });
    const dix = classeSurDix(classe);
    const periodes = await Promise.all(anciennes.filter(function (x) { return x.id >= depuis; }).map(function (x) {
        return api("relevesClasse", { sessionId: x.id, classeId: base.classeId });
    }));
    const examen = examenDe(classe.nom);
    const moys = new Map();
    periodes.forEach(function (p) {
        p.releves.forEach(function (x) {
            if (x.moyenne == null) return;
            if (!moys.has(x.eleveId)) moys.set(x.eleveId, []);
            moys.get(x.eleveId).push(Number(x.moyenne));
        });
    });
    const lignes = base.releves.map(function (x) {
        const n = moys.get(x.eleveId);
        const an = n ? Math.round(n.reduce(function (a, b) { return a + b; }, 0) / n.length * 100) / 100 : null;
        return "<tr><td><input type=\"checkbox\" name=\"e_" + esc(x.eleveId) + '" value="1"' + (!examen && an != null && an >= 10 ? " checked" : "") + "></td><td>" +
            esc(x.nom + " " + x.prenom) + "</td><td>" + (an == null ? "—" : esc(fnum(bareme(an, dix))) + (dix ? " / 10" : " / 20")) + "</td></tr>";
    }).join("");
    if (!lignes) return html + '<div class="card"><p class="vide">Aucun élève dans cette classe pour la période active.</p></div>';
    return html + '<div class="card">' + (examen ? "<p><b>Cochez les élèves admis au " + examen + " (résultats officiels).</b></p>" : "") +
        '<form data-act="passerClasse" data-confirm="' + (examen ? "Valider les élèves admis au " + examen + " ?" : "Faire passer les élèves cochés dans la classe choisie ?") + '">' +
        '<input type="hidden" name="source" value="' + esc(base.classeId) + '">' +
        '<div class="table-wrap"><table><thead><tr><th>' + (examen ? "Admis au " + examen : "Passe") + '</th><th>Élève</th><th>Moyenne annuelle</th></tr></thead><tbody>' + lignes + "</tbody></table></div>" +
        '<div class="row end">' + (examen === "BAC" ? "" : '<div><label>Nouvelle classe</label><select name="dest"' + (examen ? "" : " required") + '><option value="">' + (examen ? "Quitte l'école" : "-- Choisir --") + "</option>" +
        optionsClasses(base.classes.filter(function (c) { return c.id !== base.classeId; }), null) + "</select></div>") +
        '<button class="btn green" type="submit">' + (examen ? "Admis au " + examen : "Faire passer") + "</button></div></form></div>";
}

/** Examen national qui termine la classe : BAC (terminales), DEF (9ème) ou aucun. */
function examenDe(nom) {
    if (/^\s*(terminale|tsexp|tseco|tss|tll)/i.test(nom)) return "BAC";
    return /^\s*9/.test(nom) ? "DEF" : "";
}
