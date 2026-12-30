/* Local display hints. The lexicon records attested forms and verb government. */
(function (App) {
  'use strict';
  const verbs = new Map();
  const lemmas = new Map(), splitForms = new Map();
  function add(forms, {prefix, reflexive, cases = {}, category} = {}) {
    const [lemma, ...conjugations] = forms.split(' ');
    const verb = {lemma, prefix, reflexive, cases, category};
    lemmas.set(lemma, verb);
    for(const form of [lemma,...conjugations]){
      if(prefix && !form.startsWith(prefix)){
        if(!splitForms.has(form))splitForms.set(form,new Map());
        splitForms.get(form).set(prefix,verb);
      }else verbs.set(form,verb);
    }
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

  add('denken denke denkst denkt dachte dachtest dachten gedacht', {cases:{an:acc}});
  add('arbeiten arbeite arbeitest arbeitet arbeitete arbeiteten gearbeitet');
  add('lernen lerne lernst lernt lernte lernten gelernt');
  add('lesen lese liest lest las lasen gelesen');
  add('machen mache machst macht machte machten gemacht');
  add('gehen gehe gehst geht ging gingst gingen gegangen');
  add('kommen komme kommst kommt kam kamst kamen gekommen');
  add('essen esse isst esst aß aßen gegessen');
  add('sehen sehe siehst sieht seht sah sahen gesehen');
  add('schreiben schreibe schreibst schreibt schrieb schrieben geschrieben');
  add('besuchen besuche besuchst besucht besuchte besuchten', {cases:{'':acc}});
  add('brauchen brauche brauchst braucht brauchte brauchten gebraucht', {cases:{'':acc}});
  add('können kann kannst könnt konnte konntest konnten gekonnt', {category:'modal'});
  add('müssen muss musst müsst musste musstest mussten gemusst', {category:'modal'});
  add('dürfen darf darfst dürft durfte durftest durften gedurft', {category:'modal'});
  add('sollen soll sollst sollt sollte solltest sollten gesollt', {category:'modal'});
  add('wollen will willst wollt wollte wolltest wollten gewollt', {category:'modal'});
  add('mögen mag magst mögt mochte mochtest mochten gemocht möchte möchtest möchten möchtet', {category:'modal'});
  add('bringen bringe bringst bringt brachte brachten gebracht');
  add('bleiben bleibe bleibst bleibt blieb blieben geblieben');
  add('kaufen kaufe kaufst kauft kaufte kauften gekauft');
  add('trinken trinke trinkst trinkt trank tranken getrunken');
  add('spielen spiele spielst spielt spielte spielten gespielt');
  add('wohnen wohne wohnst wohnt wohnte wohnten gewohnt');
  add('schlafen schlafe schläfst schläft schlief schliefen geschlafen');
  add('regnen regnet regnete geregnet');
  add('sagen sage sagst sagt sagte sagten gesagt');
  add('wissen weiß weißt wisst wusste wussten gewusst');
  add('haben habe hast hat habt hatte hattest hatten hattet gehabt', {category:'auxiliary'});
  add('sein bin bist ist sind seid war warst waren wart gewesen', {category:'auxiliary'});
  add('werden werde wirst wird werdet wurde wurdest wurden geworden worden würde würdest würden würdet', {category:'auxiliary'});

  // Additional forms for reader cards. Keep dictionary lookup separate from visual hints.
  const readerForms = new Map();
  for (const forms of [
    'backen backe bäckst backst bäckt backt backte buk gebacken',
    'bieten biete bietest bietet bot boten geboten','bitten batest batet bittet',
    'binden binde bindest bindet band banden gebunden','brechen breche brichst bricht brecht brach brachen gebrochen',
    'empfehlen empfehle empfiehlst empfiehlt empfehlt empfahl empfahlen empfohlen',
    'erfahren erfahre erfährst erfährt erfahrt erfuhr erfuhren',
    'erhalten erhalte erhältst erhält erhaltet erhielt erhielten',
    'fallen falle fällst fällt fallt fiel fielen gefallen','fangen fange fängst fängt fangt fing fingen gefangen',
    'gefallen gefalle gefällst gefällt gefiel gefielen','gelingen gelingt gelang gelungen',
    'genießen genieße genießt genoss genossen','geschehen geschieht geschah',
    'gießen gieße gießt goss gossen gegossen','hängen hänge hängst hängt hing hingen gehangen',
    'heben hebe hebst hebt hob hoben gehoben','kennen kannte kanntest kannten kanntet gekannt',
    'laden lade lädst lädt ladet lud luden geladen','leihen leihe leihst leiht lieh liehen geliehen',
    'lügen lüge lügst lügt log logen gelogen','messen messe misst messt maß maßen gemessen',
    'rufen rufe rufst ruft rief riefst riefen gerufen','riechen rieche riechst riecht roch rochen gerochen',
    'rennen renne rennst rennt rannte rannten gerannt','nennen nenne nennst nennt nannte nannten genannt',
    'scheinen scheine scheinst scheint schien schienen geschienen','schlagen schlage schlägst schlägt schlug schlugen geschlagen',
    'schließen schließe schließt schloss schlossen geschlossen','schneiden schneide schneidest schneidet schnitt schnitten geschnitten',
    'schwimmen schwimme schwimmst schwimmt schwamm schwammen geschwommen','singen singe singst singt sang sangen gesungen',
    'springen springe springst springt sprang sprangen gesprungen','steigen steige steigst steigt stieg stiegen gestiegen',
    'sterben sterbe stirbst stirbt starb starben gestorben','wachsen wachse wächst wuchs wuchsen gewachsen',
    'waschen wasche wäschst wäscht wusch wuschen gewaschen','werfen werfe wirfst wirft warf warfen geworfen',
    'ziehen zogst zogt','versprechen verspreche versprichst verspricht versprach versprachen versprochen',
    'verlassen verlasse verlässt verlasst verließ verließen','vergessen vergesst vergaßt',
    'entsprechen entspreche entsprichst entspricht entsprach entsprachen entsprochen',
    'fahren fahre fährst fährt fahrt fuhr fuhrst fuhren gefahren',
    'laufen laufe läufst läuft lauft lief liefst liefen gelaufen',
    'geben gebe gibst gibt gebt gab gabst gaben gegeben',
    'nehmen nehme nimmst nimmt nehmt nahm nahmst nahmen genommen',
    'finden finde findest findet fand fandest fanden gefunden',
    'treffen treffe triffst trifft trefft traf trafst trafen getroffen',
    'stehen stehe stehst steht stand standest standen gestanden',
    'sitzen sitze sitzt saß saßen gesessen','liegen liege liegst liegt lag lagen gelegen',
    'halten halte hältst hält haltet hielt hielten gehalten',
    'heißen heiße heißt hieß hießen geheißen','kennen kenne kennst kennt kannte kannten gekannt',
    'verstehen verstehe verstehst versteht verstand verstanden',
    'vergessen vergesse vergisst vergesst vergaß vergaßen',
    'bekommen bekomme bekommst bekommt bekam bekamen',
    'verlieren verliere verlierst verliert verlor verloren',
    'gewinnen gewinne gewinnst gewinnt gewann gewannen gewonnen',
    'beginnen beginne beginnst beginnt begann begannen begonnen',
    'lassen lasse lässt lasst ließ ließen gelassen','tun tue tust tut tat taten getan',
    'fliegen fliege fliegst fliegt flog flogen geflogen','ziehen ziehe ziehst zieht zog zogen gezogen',
    'tragen trage trägst trägt tragt trug trugen getragen','lesen lasest last',
    'sehen saht sahst','kommen kamt kamst','essen aßt aßest','sprechen sprachst spracht sprecht',
    'gehen gingt','schreiben schriebst schriebt','helfen halfst halft helft',
    'sein wäre wärst wären wärt sei seien','haben hätte hättest hätten hättet',
    'können könnte könntest könnten könntet','müssen müsste müsstest müssten müsstet',
    'dürfen dürfte dürftest dürften dürftet','laufen lieft','denken dachtest dachtet'
  ]) {
    const [lemma,...variants]=forms.split(' ');
    for (const form of variants) readerForms.set(form,lemma);
  }
  const regularVerbs = [
    'antworten arbeiten bauen benutzen bestellen besuchen bezahlen brauchen diskutieren erklären',
    'erzählen fehlen folgen fotografieren fragen funktionieren fühlen gehören glauben gratulieren',
    'hoffen holen hören informieren kaufen kochen kosten lachen leben legen',
    'lernen lieben malen markieren organisieren packen passieren planen probieren reden',
    'reisen reparieren reservieren sagen schauen schenken schicken spielen stellen stimmen',
    'studieren suchen tanzen telefonieren trainieren verdienen verkaufen versuchen warten weinen',
    'wiederholen wohnen zahlen zeigen zählen öffnen',
  ].join(' ');
  for(const lemma of regularVerbs.split(' ')){
    const stem=lemma.slice(0,-2);
    const base=stem+(/(?:[td]|[fn]n)$/.test(stem)?'e':'');
    for(const ending of ['st','t','te','test','ten','tet'])readerForms.set(base+(ending==='st'&&/[szß]$/.test(base)?'t':ending),lemma);
    readerForms.set(stem+'e',lemma);
    readerForms.set((/^(?:be|er|ver|wieder|gehör)|ieren$/.test(lemma)?'':'ge')+base+'t',lemma);
  }

  function readerVerb(raw, sentence, position, analysis) {
    if(!raw || !sentence || sentence.length>12000 || !/^[\p{L}\p{M}]+$/u.test(raw))return;
    const tokens=analysis?.readerTokens||[...sentence.matchAll(/[\p{L}\p{M}\p{N}]+(?:[-’'][\p{L}\p{M}\p{N}]+)*/gu)];
    let token=tokens[Number(position)-1];
    if(token?.[0]!==raw){
      const matches=tokens.filter(t=>t[0]===raw);
      token=matches.length===1?matches[0]:null;
    }
    if(!token || (token.index>0 && /^\p{Lu}/u.test(raw)))return;
    const detail=(analysis||analyze(sentence)).subjectsAt.get(token.index);
    if(detail){
      const {verb}=detail;
      return {front:(verb.reflexive?'sich ':'')+verb.lemma, gloss:principal[verb.lemma]?.[4]};
    }
    const form=raw.toLowerCase();
    const i=tokens[Number(position)-1]===token?Number(position)-1:tokens.indexOf(token);
    const subject=tokens[i-1]?.[0]||'';
    const split=splitForms.get(form);
    if(split && /^\p{Lu}/u.test(subject)){
      const clause=sentence.slice(token.index+raw.length).split(/[.,;:!?]/u,1)[0].trim();
      const verb=split.get(clause.split(/\s+/).pop()?.toLowerCase());
      if(verb)return {front:verb.lemma,gloss:principal[verb.lemma]?.[4]};
    }
    const lemma=readerForms.get(form)||verbs.get(form)?.lemma;
    if(!lemma||/^\p{Lu}/u.test(raw)||['weiß','bitte','soll','liebe','frage','denke','möchte'].includes(form))return;
    const helper=tokens.slice(Math.max(0,i-7),i).some(t=>conjugationHelpers.has(t[0].toLowerCase()));
    if(!Object.hasOwn(pronouns,subject.toLowerCase())&&!Object.hasOwn(pronouns,tokens[i+1]?.[0]?.toLowerCase())&&!/^\p{Lu}/u.test(subject)&&!helper)return;
    return {front:lemma,gloss:principal[lemma]?.[4]};
  }

  // Third-person singular, simple past, participle, Perfekt auxiliary, Arabic gloss.
  const principal = {
    aufstehen:['steht auf','stand auf','aufgestanden','sein','ينهض'], anrufen:['ruft an','rief an','angerufen','haben','يتصل هاتفيًا'],
    einkaufen:['kauft ein','kaufte ein','eingekauft','haben','يتسوّق'], teilnehmen:['nimmt teil','nahm teil','teilgenommen','haben','يشارك'],
    nachdenken:['denkt nach','dachte nach','nachgedacht','haben','يفكّر مليًا'], anfangen:['fängt an','fing an','angefangen','haben','يبدأ'],
    aufhören:['hört auf','hörte auf','aufgehört','haben','يتوقّف'], mitkommen:['kommt mit','kam mit','mitgekommen','sein','يأتي مع شخص'],
    zurückfahren:['fährt zurück','fuhr zurück','zurückgefahren','sein','يعود بالمركبة'], ausgehen:['geht aus','ging aus','ausgegangen','sein','يخرج'],
    vorbereiten:['bereitet vor','bereitete vor','vorbereitet','haben','يُحضّر'], einladen:['lädt ein','lud ein','eingeladen','haben','يدعو'],
    freuen:['freut sich','freute sich','gefreut','haben','يفرح'], interessieren:['interessiert sich','interessierte sich','interessiert','haben','يهتمّ'],
    beschäftigen:['beschäftigt sich','beschäftigte sich','beschäftigt','haben','ينشغل بـ'], erinnern:['erinnert sich','erinnerte sich','erinnert','haben','يتذكّر'],
    entschuldigen:['entschuldigt sich','entschuldigte sich','entschuldigt','haben','يعتذر'], bedanken:['bedankt sich','bedankte sich','bedankt','haben','يشكر'],
    beschweren:['beschwert sich','beschwerte sich','beschwert','haben','يشتكي'], bewerben:['bewirbt sich','bewarb sich','beworben','haben','يتقدّم بطلب'],
    gewöhnen:['gewöhnt sich','gewöhnte sich','gewöhnt','haben','يعتاد'], kümmern:['kümmert sich','kümmerte sich','gekümmert','haben','يعتني بـ'],
    entscheiden:['entscheidet sich','entschied sich','entschieden','haben','يقرّر'], unterhalten:['unterhält sich','unterhielt sich','unterhalten','haben','يتحدّث'],
    wünschen:['wünscht sich','wünschte sich','gewünscht','haben','يتمنّى'], warten:['wartet','wartete','gewartet','haben','ينتظر'],
    sprechen:['spricht','sprach','gesprochen','haben','يتكلّم'], träumen:['träumt','träumte','geträumt','haben','يحلم'],
    verzichten:['verzichtet','verzichtete','verzichtet','haben','يتخلّى عن'], hoffen:['hofft','hoffte','gehofft','haben','يأمل'],
    antworten:['antwortet','antwortete','geantwortet','haben','يجيب'], bitten:['bittet','bat','gebeten','haben','يطلب'],
    gehören:['gehört','gehörte','gehört','haben','ينتمي'], abhängen:['hängt ab','hing ab','abgehangen','haben','يعتمد على'],
    zweifeln:['zweifelt','zweifelte','gezweifelt','haben','يشكّ'], leiden:['leidet','litt','gelitten','haben','يعاني'],
    helfen:['hilft','half','geholfen','haben','يساعد'], denken:['denkt','dachte','gedacht','haben','يفكّر'], arbeiten:['arbeitet','arbeitete','gearbeitet','haben','يعمل'],
    lernen:['lernt','lernte','gelernt','haben','يتعلّم'], lesen:['liest','las','gelesen','haben','يقرأ'],
    machen:['macht','machte','gemacht','haben','يفعل'], gehen:['geht','ging','gegangen','sein','يذهب'],
    kommen:['kommt','kam','gekommen','sein','يأتي'], essen:['isst','aß','gegessen','haben','يأكل'],
    sehen:['sieht','sah','gesehen','haben','يرى'], schreiben:['schreibt','schrieb','geschrieben','haben','يكتب'],
    besuchen:['besucht','besuchte','besucht','haben','يزور'], brauchen:['braucht','brauchte','gebraucht','haben','يحتاج'],
    können:['kann','konnte','gekonnt','haben','يستطيع'], müssen:['muss','musste','gemusst','haben','يجب عليه'],
    dürfen:['darf','durfte','gedurft','haben','يُسمح له'], sollen:['soll','sollte','gesollt','haben','يُفترض أن'],
    wollen:['will','wollte','gewollt','haben','يريد'], mögen:['mag','mochte','gemocht','haben','يحبّ'],
    bringen:['bringt','brachte','gebracht','haben','يجلب'], bleiben:['bleibt','blieb','geblieben','sein','يبقى'],
    kaufen:['kauft','kaufte','gekauft','haben','يشتري'], trinken:['trinkt','trank','getrunken','haben','يشرب'],
    spielen:['spielt','spielte','gespielt','haben','يلعب'], wohnen:['wohnt','wohnte','gewohnt','haben','يسكن'],
    schlafen:['schläft','schlief','geschlafen','haben','ينام'], regnen:['regnet','regnete','geregnet','haben','تمطر'],
    sagen:['sagt','sagte','gesagt','haben','يقول'], wissen:['weiß','wusste','gewusst','haben','يعلم'],
    haben:['hat','hatte','gehabt','haben','يملك'], sein:['ist','war','gewesen','sein','يكون'],
    werden:['wird','wurde','geworden','sein','يصبح']
  };
  const participles = new Set(Object.values(principal).map(forms=>forms[2]).concat('worden'));
  const subordinate = new Set('weil dass obwohl wenn ob bevor nachdem sobald falls seitdem damit während'.split(' '));
  const coordinate = new Set('und oder aber denn sondern doch'.split(' '));
  const inversion = new Set('deshalb deswegen darum trotzdem dann danach sonst dennoch'.split(' '));
  const commonInfinitives = new Set(['sein','haben','bleiben','fahren','trinken','schlafen','spielen','wohnen','aufmachen','mitbringen','kaufen']);
  const infinitive = word => !!word && (lemmas.has(word) || commonInfinitives.has(word));
  const finite = (word,subject) => verbs.has(word) && !/^(?:gewesen|worden|geworden)$/.test(word) &&
    (!infinitive(word) || ['wir','sie'].includes(subject));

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
    const spans = [], cases = new Set(), subjectsAt = new Map(), linksAt = new Map();
    if (text.length > 12000) return {spans, cases: [], subjectsAt, linksAt};
    const verbAt = (word,verb) => {
      if(!subjectsAt.has(word.index))subjectsAt.set(word.index,{verb,government:new Map()});
      return subjectsAt.get(word.index);
    };
    const marked=new Set();
    const mark = (token, kind, length = token[0].length) => {
      if(marked.has(token.index))return;
      marked.add(token.index);
      spans.push({start:token.index,end:token.index+length,kind});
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
      const hasSubjectNear = index => lower.slice(Math.max(0,index-2),index+3).some(word=>Object.hasOwn(pronouns,word)) ||
        [words[index-1],words[index+1]].some(word=>word && /^\p{Lu}/u.test(word[0]) &&
          !Object.hasOwn(pronouns,word[0].toLowerCase()));
      function markLink(connector,verbIndex,subject,type) {
        if(!finite(lower[verbIndex],subject))return;
        if(!linksAt.has(words[connector].index)&&!linksAt.has(words[verbIndex].index)){
          mark(words[connector],type);
          linksAt.set(words[connector].index,type);
          linksAt.set(words[verbIndex].index,type);
          verbAt(words[verbIndex],verbs.get(lower[verbIndex]));
        }
      }
      for(let connector=0;connector<words.length-2;connector++){
        const form=lower[connector],next=lower[connector+1],after=lower[connector+2];
        if(coordinate.has(form)&&
          Object.hasOwn(pronouns,next))markLink(connector,connector+2,next,'coordinate');
        else if(connector===0&&subordinate.has(form)&&Object.hasOwn(pronouns,next))
          markLink(connector,words.length-1,next,'subordinate');
        else if(connector===0&&inversion.has(form)&&Object.hasOwn(pronouns,after))
          markLink(connector,connector+1,after,'inversion');
      }
      for (let i=0; i<words.length; i++) {
        const form = lower[i];
        const splitVerb = i<words.length-1 ? splitForms.get(form)?.get(lower[words.length-1]) : null;
        const verb = splitVerb || verbs.get(form);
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
        const complement=lower.slice(i+1);
        const clauseBoundary=complement.findIndex((word,j)=>j>0&&coordinate.has(word)&&verbs.has(complement[j+1]));
        if(clauseBoundary>=0)complement.length=clauseBoundary;
        const preceding = lower.slice(0,i);
        const finalSubordinateVerb = i===words.length-1 && subordinate.has(lower[0]) &&
          Object.hasOwn(pronouns,lower[1]);
        const modalInfinitive = complement.some(infinitive) ||
          (finalSubordinateVerb && infinitive(lower[i-1]));
        const modalUse = modalInfinitive && (hasSubjectNear(i) || finalSubordinateVerb);
        const auxiliaryUse = hasSubjectNear(i) && (complement.some(word=>participles.has(word)) ||
          (verb.lemma==='werden' && complement.some(infinitive))) ||
          (i===words.length-1 && subordinate.has(lower[0]) &&
            preceding.some(word=>participles.has(word)));
        if(verb.category==='modal' && (modalUse || simplePhrase&&words.length===1))mark(words[i],'modal');
        if(verb.category==='auxiliary' && (auxiliaryUse || simplePhrase&&words.length===1))mark(words[i],'auxiliary');
        const confirmedLexical = confidentSubject || joined || split || hasSubjectNear(i) ||
          (infinitive(form) && preceding.some(word=>verbs.get(word)?.category==='modal'));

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
          verbAt(words[i],verb).government.set('',verb.reflexive);
        }
        if((simplePhrase||confirmedLexical) && (!prefix||joined||split))verbAt(words[i],verb);
        if (!simplePhrase && !confidentSubject && !hasSubjectNear(i)) continue;
        const government = prefix && !joined && !split ? {} : verb.cases;
        for (const [prep, grammarCase] of Object.entries(government)) {
          if (!prep) { cases.add(grammarCase); verbAt(words[i],verb).government.set('',grammarCase); continue; }
          const candidates = lower.map((word,j) => word === prep ? j : -1).filter(j => j >= 0 && j !== i);
          if (candidates.length !== 1) continue;
          const j = candidates[0];
          if (simplePhrase && j === words.length-1 && j === Math.max(i, reflex ?? -1)+1) {
            mark(words[j], 'preposition'); cases.add(prep+' + '+grammarCase); verbAt(words[i],verb).government.set(prep,grammarCase); continue;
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
          verbAt(words[i],verb).government.set(prep,grammarCase);
        }
      }
    }
    const labels = [...cases];
    const governed = new Set(labels.filter(label => label.includes(' + ')).map(label => label.split(' + ')[1]));
    return {spans:spans.sort((a,b) => a.start-b.start), cases:labels.filter(label => !governed.has(label)), subjectsAt, linksAt};
  }

  function presentation(text, options){
    const analysis=analyze(text,options);
    return {...analysis, colorsAt:new Map(analysis.spans.map(hint=>[hint.start,hint]))};
  }

  function tokenMarkup(token, offset, analysis, interactive=false, badges=false){
    const esc=App.util.esc;
    const hint=analysis.colorsAt.get(offset);
    const detail=analysis.subjectsAt.get(offset);
    const link=analysis.linksAt.get(offset);
    const classes=[];
    let markup=esc(token);
    if(hint){
      const size=hint.end-hint.start;
      const style='de-'+hint.kind+' de-hint de-feature-'+featureFor(hint.kind);
      if(size<token.length)markup='<span class="'+style+'">'+esc(token.slice(0,size))+'</span>'+esc(token.slice(size));
      else classes.push(style);
    }
    if(link)classes.push('de-feature-conjunction','de-link','de-link-'+link);
    if(!detail&&!classes.length&&!hint)return markup;
    let attrs='';
    if(detail){
      classes.push('de-verb');
      if(interactive)attrs=(featureVisible('details')?' role="button" tabindex="0"':' tabindex="-1"')+' data-de-verb="'+esc(detail.verb.lemma)+'"';
      const cases=[...new Set(detail.government.values())];
      const preps=[...detail.government.keys()].filter(Boolean);
      if(preps.length)attrs+=' data-de-preps="'+esc(preps.join(' '))+'"';
      if(cases.length&&badges)attrs+=' data-de-case="'+cases.join(' · ')+'"';
    }
    return '<span class="'+classes.join(' ')+'"'+attrs+'>'+markup+'</span>';
  }
  function html(text, lang, options) {
    text = String(text || '');
    const escape = App.util.esc;
    if (lang !== 'de' || text.length>12000) return escape(text);
    const analysis=presentation(text,options);
    let cursor = 0, out = '';
    for (const word of text.matchAll(/[\p{L}\p{M}]+/gu)){
      out+=escape(text.slice(cursor,word.index))+tokenMarkup(word[0],word.index,analysis,options?.interactive,options?.interactive);
      cursor=word.index+word[0].length;
    }
    return out+escape(text.slice(cursor));
  }

  function badges(labels) {
    return [...new Set(labels)].map(label => '<span class="de-case" lang="de" dir="ltr">' + App.util.esc(label) + '</span>').join('');
  }

  const features=['article','prefix','reflexive','preposition','modal','auxiliary','case','conjunction','details'];
  const modes=['normal','learning','test','progressive'];
  const formKeys=['grammarPresent','grammarPast','grammarParticiple','grammarAuxiliary'];
  const prepForms={
    auf:['worauf','darauf'],an:['woran','daran'], über:['worüber','darüber'], für:['wofür','dafür'],
    mit:['womit','damit'], bei:['wobei','dabei'], von:['wovon','davon'], um:['worum','darum'],
    gegen:['wogegen','dagegen'], zu:['wozu','dazu'], unter:['worunter','darunter']
  };
  function featureFor(kind){
    if(['der','die','das','plural'].includes(kind))return 'article';
    if(['subordinate','coordinate','inversion'].includes(kind))return 'conjunction';
    return kind;
  }
  function grammarMode(){
    const value=App.state?.settings?.grammarMode;
    return modes.includes(value)?value:'learning';
  }
  function featureVisible(name,element){
    const settings=App.state?.settings;
    const mode=grammarMode();
    if(settings?.germanColors===false||mode==='test'||settings?.grammarFeatures?.[name]===false)return false;
    if(mode==='normal')return name==='article';
    const stage=element?.closest?.('#flashCard')?.dataset.deStage;
    return stage!=='3' && !(stage==='2'&&['case','conjunction','modal','auxiliary','details'].includes(name));
  }

  function syncInteractivity(root){
    root?.querySelectorAll('[data-de-verb]').forEach(node=>{
      const enabled=featureVisible('details',node);
      node.tabIndex=enabled?0:-1;
      if(enabled)node.setAttribute('role','button');else node.removeAttribute('role');
    });
  }

  let readGeneration=0;
  function studyHints(card){
    const generation=++readGeneration, root=document.getElementById('flashCard');
    closePopover();
    if(!root)return;
    root.removeAttribute('data-de-stage');
    if(grammarMode()!=='progressive'||!card?.id||!App.db?.latestGrammarRatings)return;
    root.dataset.deStage='3';
    App.db.latestGrammarRatings(card.id).then(rows=>{
      if(generation!==readGeneration||App.state.lastView!=='study')return;
      root.dataset.deStage=streakStage(rows);
      syncInteractivity(root);
    }).catch(()=>{if(generation===readGeneration){root.dataset.deStage='1';syncInteractivity(root);}});
  }
  function streakStage(rows){
    let streak=0;
    for(const rating of rows){
      if(![2,3,4,'hard','good','easy'].includes(rating))break;
      streak++;
    }
    return streak>=5?'3':streak>=3?'2':'1';
  }

  let lastAnchor;
  function closePopover(restoreFocus=false){
    const pop=document.getElementById('deVerbInfo');
    if(!pop||pop.hidden||!lastAnchor)return;
    if(pop._topLayer)pop.hidePopover();
    pop._topLayer=false;
    pop.hidden=true;
    if(restoreFocus&&lastAnchor?.isConnected)lastAnchor.focus({preventScroll:true});
    lastAnchor=null;
  }

  function openPopover(anchor){
    const verb=lemmas.get(anchor.dataset.deVerb);
    if(!verb||!featureVisible('details',anchor))return;
    if(lastAnchor===anchor){closePopover(true);return;}
    closePopover();
    const pop=document.getElementById('deVerbInfo');
    const title=document.getElementById('deVerbTitle');
    const list=document.getElementById('deVerbFields');
    const forms=principal[verb.lemma];
    title.textContent=(verb.reflexive?'sich ':'')+verb.lemma;
    list.replaceChildren();
    function row(name,value,dir='ltr'){
      if(!value)return;
      const label=document.createElement('dt'), data=document.createElement('dd');
      label.textContent=App.t(name);data.textContent=value;data.dir=dir;
      list.append(label,data);
    }
    formKeys.forEach((key,i)=>row(key,forms?.[i]));
    const relevant=anchor.dataset.dePreps?.split(' ')||[];
    if(verb.reflexive)row('grammarReflexive',verb.reflexive);
    const government=Object.entries(verb.cases).filter(([prep])=>!relevant.length||relevant.includes(prep));
    for(const [prep,grammarCase] of government){
      if(prep)row('grammarPreposition',prep+' + '+grammarCase);
      else row('grammarCase',grammarCase);
      if(prepForms[prep]){
        row('grammarQuestionWord',prepForms[prep][0]);
        row('grammarPronominal',prepForms[prep][1]);
      }
    }
    row('grammarMeaning',forms?.[4],'rtl');
    const translation=document.getElementById('deVerbTranslate');
    translation.hidden=!anchor.closest('.rx-token');
    translation.onclick=()=>{
      const token=anchor.closest('.rx-token');
      closePopover();
      token?.dispatchEvent(new MouseEvent('click',{bubbles:true,altKey:true}));
    };
    lastAnchor=anchor;
    pop.hidden=false;
    pop._topLayer=typeof pop.showPopover==='function';
    if(pop._topLayer)pop.showPopover();
    const rect=anchor.getBoundingClientRect();
    const width=pop.offsetWidth;
    const height=pop.offsetHeight;
    pop.style.left=Math.max(8,Math.min(innerWidth-width-8,rect.left+(rect.width-width)/2))+'px';
    pop.style.top=(rect.bottom+8+height<=innerHeight
      ? rect.bottom+8
      : Math.max(8,rect.top-height-8))+'px';
    document.getElementById('deVerbClose').focus({preventScroll:true});
  }

  function sync() {
    const settings=App.state.settings;
    const enabled = settings.germanColors !== false;
    document.body.classList.toggle('de-colors-off', !enabled);
    document.body.dataset.grammarMode=grammarMode();
    const toggle=document.getElementById('deToggle');
    toggle.setAttribute('aria-pressed',String(enabled&&grammarMode()!=='test'));
    document.getElementById('germanColors').checked=enabled;
    document.getElementById('readerColors').checked=enabled;
    document.getElementById('readerGrammarMode').value=grammarMode();
    const mode=document.getElementById('grammarMode');
    if(mode)mode.value=grammarMode();
    for(const name of features){
      const on=settings.grammarFeatures?.[name]!==false;
      document.body.classList.toggle('de-disable-'+name,!on);
      const input=document.querySelector('[data-de-setting="'+name+'"]');
      if(input)input.checked=on;
    }
    syncInteractivity(document);
    closePopover();
  }

  function saveSettings(){
    sync();
    return App.store.saveSettings(App.state.settings).catch(()=>App.util.toast(App.t('saveFailed'),'error'));
  }
  function setEnabled(enabled) {
    App.state.settings.germanColors = enabled;
    return saveSettings();
  }

  function bind() {
    const toggle = document.getElementById('deToggle');
    const setting = document.getElementById('germanColors');
    toggle.onclick = () => {
      if(grammarMode()==='test'){
        App.state.settings.grammarMode='learning';
        setEnabled(true);
      }else setEnabled(App.state.settings.germanColors===false);
    };
    setting.onchange = () => setEnabled(setting.checked);
    document.getElementById('readerColors').onchange=e=>setEnabled(e.target.checked);
    document.getElementById('readerGrammarMode').onchange=e=>{
      App.state.settings.grammarMode=e.target.value;
      saveSettings();
    };
    document.getElementById('grammarMode').onchange=e=>{
      App.state.settings.grammarMode=e.target.value;
      saveSettings();
    };
    document.querySelectorAll('[data-de-setting]').forEach(input=>{
      input.onchange=()=>{
        App.state.settings.grammarFeatures={...App.state.settings.grammarFeatures,[input.dataset.deSetting]:input.checked};
        saveSettings();
      };
    });
    document.getElementById('deVerbClose').onclick=()=>closePopover(true);
    document.getElementById('deVerbInfo').onkeydown=event=>event.stopPropagation();
    document.addEventListener('click',event=>{
      const anchor=event.target.closest?.('[data-de-verb]');
      if(!event.altKey&&anchor&&featureVisible('details',anchor)&&window.getSelection()?.isCollapsed!==false){
        event.preventDefault();
        event.stopImmediatePropagation();
        openPopover(anchor);
      }else if(!event.target.closest?.('#deVerbInfo'))closePopover();
    },true);
    document.addEventListener('keydown',event=>{
      const pop=document.getElementById('deVerbInfo');
      if(!pop.hidden&&event.key==='Escape'){
        event.preventDefault();event.stopImmediatePropagation();closePopover(true);return;
      }
      const anchor=event.target.closest?.('[data-de-verb]');
      if(anchor&&featureVisible('details',anchor)&&['Enter',' '].includes(event.key)){
        event.preventDefault();event.stopImmediatePropagation();openPopover(anchor);
      }
    },true);
    window.addEventListener('resize',()=>closePopover());
    document.addEventListener('scroll',event=>{
      if(!event.target.closest?.('#deVerbInfo'))closePopover();
    },true);
  }
  document.addEventListener('DOMContentLoaded', bind);

  App.germanColors = {analyze, html, badges, nounFields, sync, setEnabled, presentation, tokenMarkup,
    closePopover, studyHints, streakStage, readerVerb};
})(window.App);
