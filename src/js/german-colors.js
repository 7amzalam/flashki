/* Local display hints. The lexicon records attested forms and verb government. */
(function (App) {
  'use strict';
  const verbs = new Map();
  function add(forms, {prefix, reflexive, cases = {}} = {}) {
    const verb = {prefix, reflexive, cases};
    forms.split(' ').forEach(form => verbs.set(form, verb));
  }
  const acc = 'Akkusativ', dat = 'Dativ';
  add('aufstehen aufstehe aufstehst aufsteht aufstand aufstanden aufzustehen aufgestanden stehe stehst steht stehen stand standest standen', {prefix:'auf'});
  add('anrufen anrufe anrufst anruft anrief anriefen anzurufen angerufen rufe rufst ruft rufen rief riefst riefen', {prefix:'an'});
  add('einkaufen einkaufe einkaufst einkauft einkaufte einkauften einzukaufen eingekauft kaufe kaufst kauft kaufen kaufte kauften', {prefix:'ein'});
  add('teilnehmen teilnehme teilnimmst teilnimmt teilnahm teilnahmen teilzunehmen teilgenommen nehme nimmst nimmt nehmen nahm nahmst nahmen', {prefix:'teil', cases:{an:dat}});
  add('nachdenken nachdenke nachdenkst nachdenkt nachdachte nachdachten nachzudenken nachgedacht denke denkst denkt denken dachte dachtest dachten gedacht', {prefix:'nach', cases:{über:acc}});
  add('anfangen anfange anfängst anfängt anfing anfingen anzufangen angefangen fange fängst fängt fangen fing fingen', {prefix:'an', cases:{mit:dat}});
  add('aufhören aufhöre aufhörst aufhört aufhörte aufhörten aufzuhören aufgehört höre hörst hört hören hörte hörten', {prefix:'auf', cases:{mit:dat}});
  add('mitkommen mitkomme mitkommst mitkommt mitkam mitkamen mitzukommen mitgekommen komme kommst kommt kommen kam kamst kamen', {prefix:'mit'});
  add('zurückfahren zurückfahre zurückfährst zurückfährt zurückfuhr zurückfuhren zurückzufahren zurückgefahren fahre fährst fährt fahren fuhr fuhren', {prefix:'zurück'});
  add('ausgehen ausgehe ausgehst ausgeht ausging ausgingen auszugehen ausgegangen gehe gehst geht gehen ging gingst gingen', {prefix:'aus'});
  add('vorbereiten vorbereite vorbereitest vorbereitet vorbereitete vorbereiteten vorzubereiten bereite bereitest bereitet bereiten bereitete bereiteten', {prefix:'vor', cases:{auf:acc}});
  add('einladen einlade einlädst einlädt einlud einluden einzuladen eingeladen lade lädst lädt laden lud luden', {prefix:'ein', cases:{zu:dat}});
  add('freuen freue freust freut freute freuten gefreut', {reflexive:acc, cases:{auf:acc, über:acc}});
  add('interessieren interessiere interessierst interessiert interessierte interessierten', {reflexive:acc, cases:{für:acc}});
  add('beschäftigen beschäftige beschäftigst beschäftigt beschäftigte beschäftigten', {reflexive:acc, cases:{mit:dat}});
  add('erinnern erinnere erinnerst erinnert erinnerte erinnerten', {reflexive:acc, cases:{an:acc}});
  add('entschuldigen entschuldige entschuldigst entschuldigt entschuldigte entschuldigten', {reflexive:acc, cases:{bei:dat, für:acc}});
  add('bedanken bedanke bedankst bedankt bedankte bedankten', {reflexive:acc, cases:{bei:dat, für:acc}});
  add('beschweren beschwere beschwerst beschwert beschwerte beschwerten', {reflexive:acc, cases:{über:acc, bei:dat}});
  add('bewerben bewerbe bewirbst bewirbt bewarb bewarben beworben', {reflexive:acc, cases:{um:acc, bei:dat}});
  add('gewöhnen gewöhne gewöhnst gewöhnt gewöhnte gewöhnten', {reflexive:acc, cases:{an:acc}});
  add('kümmern kümmere kümmerst kümmert kümmerte kümmerten gekümmert', {reflexive:acc, cases:{um:acc}});
  add('entscheiden entscheide entscheidest entscheidet entschied entschieden', {reflexive:acc, cases:{für:acc, gegen:acc}});
  add('unterhalten unterhalte unterhältst unterhält unterhielt unterhielten', {reflexive:acc, cases:{mit:dat, über:acc}});
  add('wünschen wünsche wünschst wünscht wünschte wünschten gewünscht', {reflexive:dat});
  add('warten warte wartest wartet wartete warteten gewartet', {cases:{auf:acc}});
  add('sprechen spreche sprichst spricht sprach sprachen gesprochen', {cases:{über:acc, mit:dat, von:dat}});
  add('träumen träume träumst träumt träumte träumten geträumt', {cases:{von:dat}});
  add('verzichten verzichte verzichtest verzichtet verzichtete verzichteten', {cases:{auf:acc}});
  add('hoffen hoffe hoffst hofft hoffte hofften gehofft', {cases:{auf:acc}});
  add('antworten antworte antwortest antwortet antwortete antworteten geantwortet', {cases:{auf:acc}});
  add('bitten bitte bittest bittet bat baten gebeten', {cases:{um:acc}});
  add('gehören gehöre gehörst gehört gehörte gehörten', {cases:{zu:dat}});
  add('abhängen abhänge abhängst abhängt abhing abhingen abzuhängen abgehangen hänge hängst hängt hängen hing hingen', {prefix:'ab', cases:{von:dat}});
  add('zweifeln zweifle zweifelst zweifelt zweifelte zweifelten gezweifelt', {cases:{an:dat}});
  add('leiden leide leidest leidet litt litten gelitten', {cases:{an:dat, unter:dat}});
  add('helfen helfe hilfst hilft half halfen geholfen', {cases:{'':dat}});

  const masculine = new Set('Arbeitsvertrag Arbeitsmarkt Vertrag Beruf Tisch Bus Zug Mann Vater Sohn Freund Lehrer Tag Monat Bahnhof Kurs Deutschkurs'.split(' '));
  const neuter = new Set('Arbeitslosengeld Buch Haus Kind Mädchen Auto Beispiel Problem Fenster Wort Zimmer Jahr Telefon'.split(' '));
  const feminine = new Set('Bewerbung Arbeit Ausbildung Wohnung Schule Sprache Straße Frage Antwort Reise Woche Zeit Stadt Universität Prüfung Rechnung Erfahrung Lösung Einladung Entscheidung Möglichkeit Nachricht Zeitung Bibliothek Information Freiheit Gesundheit Sicherheit Übung Geschichte Frau Mutter Tochter Schwester Freundin Lehrerin Verkäuferin Ärztin'.split(' '));
  const plural = new Set('Arbeitsverträge Arbeitsmärkte Bewerbungen Verträge Märkte Kinder Leute Eltern Ferien Geschwister Bücher Wörter Tage Häuser Freunde Frauen Männer Städte Wochen Antworten Fragen Übungen Prüfungen Sprachen Reisen Geschichten Wohnungen Straßen Schulen Zeiten Nachrichten'.split(' '));
  const pronouns = {
    ich: ['mich','mir'], du: ['dich','dir'], er: ['sich','sich'], sie: ['sich','sich'],
    es: ['sich','sich'], wir: ['uns','uns'], ihr: ['euch','euch'], man: ['sich','sich']
  };
  const conjugationHelpers = new Set('habe hast hat haben habt hatte hatten bin bist ist sind seid war waren werde wirst wird werden würde würden kann kannst können muss musst müssen will willst wollen soll sollen möchte möchten'.split(' '));
  const tagsForPlural = /^(?:(?:grammar|number)[:_ -])?(?:plural|pl|mehrzahl)$/i;
  const tagsForFeminine = /^(?:(?:grammar|gender)[:_ -])?(?:feminin|feminine|fem|f)$/i;
  const fieldKey = name => String(name || '').toLowerCase().replace(/[^a-zäöü]/g, '');

  function nounFields(meaning) {
    const fields = meaning?.ankiFields || [];
    const read = names => String(fields.find(f => names.includes(fieldKey(f.name)))?.value || '')
      .replace(/<[^>]*>/g, '').trim();
    const article = read(['articledisplay','article','artikel','definitearticle']).toLowerCase();
    const plurals = read(['plural','pluralform','mehrzahl','nomenplural']).replace(/^die\s+/i, '');
    return {article, noun: meaning?.lemma?.replace(/^(der|die|das)\s+/i, '').trim(), plural: plurals};
  }

  function analyze(input, options = {}) {
    const text = String(input || '');
    const spans = [], cases = new Set();
    if (text.length > 12000) return {spans, cases: []};
    const mark = (token, kind, length = token[0].length) => {
      if (!spans.some(span => span.start === token.index)) spans.push({start:token.index,end:token.index+length,kind});
    };
    const clauses = Array.from(text.matchAll(/[^.!?;,:()\n]+/g));
    const headword = /^\s*(?:der|die|das)\s+\p{Lu}[\p{L}\p{M}-]*(?:\s*\([^)]*\))?\s*[.!]?\s*$/iu.test(text);
    const tags = options.tags || [];
    for (const clause of clauses) {
      const words = Array.from(clause[0].matchAll(/[\p{L}\p{M}]+/gu));
      for (const word of words) word.index += clause.index;
      const lower = words.map(word => word[0].normalize('NFC').toLowerCase());
      if (!words.length) continue;
      const relation = /\(\s*(?:die)\s+/iu.test(text.slice(0, clause.index + 4)) &&
        clause.index > 0 && text[clause.index - 1] === '(' && headword;
      for (let i=0; i<words.length-1; i++) {
        const article = lower[i], noun = words[i+1][0].normalize('NFC');
        if (!/^(der|die|das)$/.test(article) || !/^\p{Lu}/u.test(noun) ||
            !/^\s+$/.test(text.slice(words[i].index + words[i][0].length, words[i+1].index))) continue;
        const matchingField = options.noun?.noun === noun && options.noun.article === article;
        const knownPlural = options.noun?.plural === noun || plural.has(noun);
        const knownFem = feminine.has(noun) || matchingField;
        if (article !== 'die') {
          const known = (article === 'der' ? masculine : neuter).has(noun);
          if (matchingField || known || (options.headword && headword && i===0 && !relation && !knownPlural && !feminine.has(noun))) {
            mark(words[i], article);
          }
          continue;
        }
        const pl = knownPlural || relation || (options.headword && headword && tags.some(tag => tagsForPlural.test(tag)));
        const fem = knownFem || (options.headword && headword && tags.some(tag => tagsForFeminine.test(tag)));
        // A plural-only Anki note can independently supply Article=die.
        if (pl && (!fem || (knownPlural && matchingField && options.noun.plural === noun))) mark(words[i], 'plural');
        else if (fem && !pl) mark(words[i], 'die');
      }

      const subjects = lower.map((word, i) => Object.hasOwn(pronouns, word) ? i : -1).filter(i => i >= 0);
      for (let i=0; i<words.length; i++) {
        const form = lower[i];
        const verb = verbs.get(form);
        if (!verb || (i > 0 && /^\p{Lu}/u.test(words[i][0]))) continue;
        const prefix = verb.prefix;
        const joined = prefix && form.startsWith(prefix);
        const simplePhrase = options.headword && words.length <= 4 && clauses.length === 1 && !subjects.length;
        const subject = subjects.length === 1 ? subjects[0] : -1;
        const confidentSubject = subject >= 0 &&
          (subject === i-1 || subject === i+1 || conjugationHelpers.has(lower[subject+1]) ||
            (subject <= 2 && i === words.length-1));
        const split = prefix && !joined && confidentSubject && i < words.length-1 &&
          lower[words.length-1] === prefix;
        if (joined && (simplePhrase || confidentSubject)) mark(words[i], 'prefix', prefix.length);
        if (split) mark(words[words.length-1], 'prefix');
        let reflex;
        if (verb.reflexive) {
          const expected = simplePhrase ? 'sich' : confidentSubject && pronouns[lower[subject]][verb.reflexive === dat ? 1 : 0];
          const near = [...new Set([i-1, i+1, subject+1, subject+2])].filter(j =>
            expected && lower[j] === expected && (simplePhrase || j > subject) &&
            !/^(?:für|mit|bei|von|an|auf|über|gegen|um|zu|ohne|neben)$/.test(lower[j-1] || ''));
          // A dative reflexive with wünschen must also have an object.
          if (near.length !== 1 || (verb.reflexive === dat && !simplePhrase && near[0] === words.length-1)) continue;
          reflex = near[0];
          mark(words[reflex], 'reflexive');
          cases.add(verb.reflexive);
        }
        if (!simplePhrase && !confidentSubject) continue;
        const government = prefix && !joined && !split
          ? (prefix === 'nach' ? {an:acc} : {}) : verb.cases;
        for (const [prep, grammarCase] of Object.entries(government)) {
          if (!prep) { cases.add(grammarCase); continue; }
          const candidates = lower.map((word,j) => word === prep ? j : -1).filter(j => j >= 0 && j !== i);
          if (candidates.length !== 1) continue;
          const j = candidates[0];
          if (simplePhrase && j === words.length-1 && j === Math.max(i, reflex ?? -1)+1) {
            mark(words[j], 'preposition'); cases.add(prep+' + '+grammarCase); continue;
          }
          if (simplePhrase || j === words.length-1 || (reflex != null && j < reflex) || lower[words.length-1] === prep) continue;
          const next = lower[j+1];
          const isDative = /^(dem|einem|den|meinem|deinem|seinem|ihrem|unserem|eurem|mir|dir|ihm|ihnen)$/.test(next);
          if (grammarCase === acc && /^(dem|einem|meinem|deinem|seinem|ihrem|unserem|eurem|mir|dir|ihm|ihnen)$/.test(next)) continue;
          if (grammarCase === dat && /^(das|ein|ein(e|en)|mich|dich|ihn)$/.test(next)) continue;
          // With warten, an unmarked location could be a place rather than its object.
          if (prep === 'auf' && /^(wart|gewart)/.test(form) &&
              !/^(einen|mich|dich|ihn)$/.test(next) &&
              !(next === 'den' && /^(Bus|Zug|Termin|Anruf)$/.test(words[j+2]?.[0])) &&
              !/^(Antwort|Hilfe|Rückmeldung|Bescheid)$/.test(words[j+2]?.[0] || words[j+1][0])) continue;
          if (prep === 'an' && prefix === 'teil' && !isDative && !/^(einer|der)$/.test(next)) continue;
          mark(words[j], 'preposition');
          cases.add(prep+' + '+grammarCase);
        }
      }
    }
    const labels = [...cases];
    const governed = new Set(labels.filter(label => label.includes(' + ')).map(label => label.split(' + ')[1]));
    return {spans:spans.sort((a,b) => a.start-b.start), cases:labels.filter(label => !governed.has(label))};
  }

  function html(text, lang, options) {
    text = String(text || '');
    const escape = App.util.esc;
    if (lang !== 'de') return escape(text);
    let cursor = 0, out = '';
    for (const hint of analyze(text, options).spans) {
      out += escape(text.slice(cursor, hint.start)) + '<span class="de-' + hint.kind + ' de-hint">' +
        escape(text.slice(hint.start, hint.end)) + '</span>';
      cursor = hint.end;
    }
    return out + escape(text.slice(cursor));
  }

  function badges(labels) {
    return [...new Set(labels)].map(label => '<span class="de-case" lang="de" dir="ltr">' + App.util.esc(label) + '</span>').join('');
  }

  function sync() {
    const enabled = App.state.settings.germanColors !== false;
    document.body.classList.toggle('de-colors-off', !enabled);
    document.getElementById('deToggle').setAttribute('aria-pressed', String(enabled));
    document.getElementById('germanColors').checked = enabled;
  }

  function setEnabled(enabled) {
    App.state.settings.germanColors = enabled;
    sync();
    return App.store.saveSettings(App.state.settings);
  }

  function bind() {
    const toggle = document.getElementById('deToggle');
    const setting = document.getElementById('germanColors');
    toggle.onclick = () => setEnabled(App.state.settings.germanColors === false)
      .catch(() => App.util.toast(App.t('saveFailed'), 'error'));
    setting.onchange = () => setEnabled(setting.checked)
      .catch(() => App.util.toast(App.t('saveFailed'), 'error'));
  }
  document.addEventListener('DOMContentLoaded', bind);

  App.germanColors = {analyze, html, badges, nounFields, sync, setEnabled};
})(window.App);
