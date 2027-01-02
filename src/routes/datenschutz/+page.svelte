<!-- What Fitsune really stores and who gets it. Whoever changes a deadline in cleanup.ts, sessions.ts or backup.ts, or asks somebody new, changes it here. -->
<script module lang="ts">
  import { texts } from '../../lib/i18n.ts';

  const TEXTS = texts({
    de: {
      title: 'Datenschutz',
      who: 'Wer dieses Fitsune betreibt',
      ownComputer: 'Dieses Fitsune läuft auf dem eigenen Rechner. Alle Daten liegen dort.',
      noOperator: 'Der Betreiber hat seinen Namen und eine Adresse noch nicht eingetragen.',
      responsible: 'Fitsune ist ein Programm, das jeder selbst betreiben kann. Verantwortlich ist, wer hier steht, und sonst niemand.',
      without: 'Ohne Anmeldung',
      noProfile: 'Fitsune legt kein Konto und kein Profil an. Es gibt keine Werbung, keine Statistik über Besucher und keine Cookies dafür.',
      list: 'Der Betreiber kann Charaktere, Corporations und Allianzen auf eine Liste setzen, die hinein dürfen oder gesperrt sind. Darauf kannst du auch stehen, wenn du nie hier warst.',
      drafts: 'Entwürfe von der Werkbank, die Flotte und deine Ansicht speichert dein Browser bei sich. Sie verlassen ihn, wenn du sie speicherst, teilst oder den Server damit rechnen lässt.',
      address: 'Deine Internetadresse hält der Server im Arbeitsspeicher, um zu viele Anfragen zu bremsen. Nach einem Neustart ist sie weg. In der Datenbank steht sie nie.',
      errors: 'Fehler schreibt der Server mit Uhrzeit und Art der Seite in sein Protokoll, ohne die Internetadresse. Wie lange es bleibt, bestimmt der Betreiber.',
      webServer: 'Der Webserver davor protokolliert Anfragen. In der Fassung, die Fitsune mitliefert, kürzt er die Internetadresse und lässt alles hinter dem Fragezeichen weg.',
      library: 'Die Bibliothek sammelt Fits aus öffentlichen Verlusten, auch von Spielern, die nie hier waren. Fitsune speichert dazu 60 Tage lang die Nummer des Killmails, aber nicht, wem das Schiff gehörte. Über die Nummer findet man das bei zKillboard.',
      withLogin: 'Mit Anmeldung über EVE',
      password: 'Dein Passwort sieht nur EVE. Fitsune bekommt von EVE eine Berechtigung für jeden Charakter.',
      stores: 'Fitsune speichert:', what: 'Was', howLong: 'Wie lange',
      rows: [
        ['Name und Nummer deiner Charaktere und welche zu einem Konto gehören, Corporation und Allianz', 'bis du den Charakter oder das Konto löschst'],
        ['Die Berechtigung von EVE, verschlüsselt', 'bis du sie beendest, sonst bis 90 Tage nach deinem letzten Besuch'],
        ['Skills, Implantate, Jump Clones, Besitz und seine Orte, deine Schiffe, Zugang zu Spielerstrukturen', 'bis du es abschaltest, sonst bis 90 Tage nach deinem letzten Besuch'],
        ['Deine Fits, Notizen, Einkaufslisten, Handelsplätze und Einstellungen', 'bis du sie löschst'],
        ['Links, mit denen du einen Fit teilst', '30 Tage'],
        ['Gruppen, Rollen, Doktrinen, was du dort freigibst und welche Freundeskreise anderer du geöffnet oder ausgeblendet hast; was du in der Gruppe deiner Corporation oder Allianz abgelehnt hast', 'bis du gehst oder sie gelöscht werden; was du abgelehnt hast, bis du es wieder einschaltest oder den Charakter löschst; was du geöffnet oder ausgeblendet hast, bis der Kreis oder dein Konto gelöscht wird; das Protokoll einer Gruppe 12 Monate'],
        ['Sperren und Einladungen in einer Gruppe: Name und Nummer von Charakter, Corporation oder Allianz, und wer sie gesetzt hat', 'bis die Leitung oder ein Moderator sie aufhebt oder die Gruppe gelöscht ist, auch wenn das Konto des Gesperrten gelöscht ist; im Protokoll der Gruppe bleibt der Name bis zu 12 Monate, auch nach dem Aufheben und nachdem das Konto gelöscht ist'],
        ['Sitzungen mit Browser und Betriebssystem, zum Beispiel „Firefox, Windows“', '14 Tage ohne Besuch, höchstens 90 Tage'],
        ['Ereignisse wie Anmeldung oder neuer Hauptcharakter, nur Art und Zeit', '90 Tage'],
        ['Fragen an den Berater und Antworten', '90 Tage'],
        ['Ein eigener KI-Schlüssel, verschlüsselt', 'bis du ihn löschst, sonst bis 90 Tage nach deinem letzten Besuch'],
        ['Wessen KI-Freigaben du abgelehnt hast', 'bis du es zurücknimmst, höchstens so lange wie beide Konten'],
        ['KI-Freigaben: für wen, von welchem Charakter, und wann jemand sie geändert hat', 'bis 12 Monate nach ihrem Ende, höchstens so lange wie das Konto, das sie erteilt hat'],
        ['Wer hinein darf oder gesperrt ist: Name und Nummer von Charakter, Corporation oder Allianz und eine Notiz des Betreibers', 'bis der Betreiber den Eintrag entfernt, auch wenn das Konto gelöscht ist'],
        ['Das ganze Konto', 'bis du es löschst, sonst bis 24 Monate nach deinem letzten Besuch'],
      ] as [string, string][],
      cookies: 'Zwei Cookies braucht die Anmeldung: eines, solange du dich bei EVE anmeldest, und eines für die Sitzung. Ein drittes mit dem Namen „sprache“ gibt es auch ohne Anmeldung: Es merkt sich ein Jahr lang die Sprache, die du gewählt hast, und sonst nichts. Ein viertes mit dem Namen „design“ merkt sich genauso das Aussehen, das du oder der Link einer anderen Seite gewählt hat. Ein fünftes gibt es nur, wenn eine Anmeldung abgelehnt wird und noch Daten von dir da sind: Damit kannst du sie 5 Minuten lang löschen lassen. Ein sechstes bringt dich auf die Seite zurück, von der aus du dich neu anmeldest, höchstens 10 Minuten lang. Andere setzt Fitsune nicht.',
      failed: 'Klappt für einen deiner Charaktere eine Abfrage bei EVE nicht, steht seine Nummer mit dem Grund im Protokoll des Servers.',
      others: 'Andere Spieler sehen von dir, was du in einer Gruppe freigibst, und den Namen deines Charakters in den Gruppen, in denen er mitmacht. In der Gruppe deiner Corporation macht er von selbst mit, in allen anderen nur, wenn du es willst. Wo er mitmacht, sehen FCs auch, welche Fits er fliegen kann. Beides kannst du auf der Seite „Gruppen“ abschalten. Liest er nur mit, sieht das niemand. Leitung und Moderatoren einer Gruppe können jeden Charakter sperren, auch wenn er nie hier war. Wer einen geteilten Link hat, sieht den Fit darin.',
      receivers: 'An wen Daten gehen',
      /** Who gets data, and which. */
      eve: ['EVE Online (Fenris Creations, Island):', 'Der Server fragt dort nach deinen Charakteren, nach Preisen und Märkten und schreibt auf deinen Klick Fits ins Spiel. EVE sieht dabei die Adresse des Servers und deine Berechtigung.'],
      images: ['images.evetech.net, auch von EVE:', 'Bilder von Schiffen und Teilen lädt dein Browser dort selbst. EVE sieht dabei deine Internetadresse und welches Bild du lädst.'],
      zkill: ['zKillboard:', 'Der Server lädt öffentliche Verluste. Fügst du einen Link zu einem Killmail ein, fragt er dort nach genau diesem. Wer du bist, erfährt zKillboard nicht.'],
      youtube: ['YouTube (Google):', 'Fügst du einen Link zu einem Video ein, fragt der Server nach seiner Beschreibung. Wer du bist, erfährt YouTube nicht.'],
      ai: ['Eine KI, nur wenn du den Berater einschaltest:', (providers: string) => `je nach Schlüssel ${providers}. Was genau dorthin geht und was damit geschieht, liest du, bevor du zustimmst, und danach auf der Seite „Konto“.`] as [string, (providers: string) => string],
      nobodyElse: 'Sonst schickt Fitsune deine Daten niemandem.',
      hoster: 'Der Server selbst kann bei einem Hoster stehen, der ihn für den Betreiber am Laufen hält.',
      backups: 'Sicherungen',
      backupTexts: [
        'Fitsune sichert seine Datenbank jeden Tag. Was du löschst, steht in der Regel noch etwa vier Wochen in alten Sicherungen. War Fitsune eine Zeit lang aus oder ist die Datenbank neu, kann es länger dauern.',
        'Der Betreiber kann Kopien an einem anderen Ort aufheben, auch bei einem anderen Anbieter. Fitsune kann sie dafür verschlüsseln, dann öffnet sie nur, wer den privaten Schlüssel hat. Wie lange sie dort bleiben, bestimmt der Betreiber.',
        'Muss der Betreiber eine Sicherung zurückspielen, ist gelöscht Geglaubtes wieder da, und er muss es noch einmal löschen. Die Datenbank von davor bleibt daneben liegen, bis er sie löscht.',
      ],
      yours: 'Ansehen, mitnehmen, löschen',
      yoursTexts: [
        'Auf der Seite „Konto“ lädst du alles zu deinem Konto als Datei herunter, beendest Sitzungen und löschst dein Konto.',
        'Auf der Seite „Crew“ schaltest du einzelne Freigaben ab und beendest alle bei EVE.',
        'Löschst du dein Konto, bleibt bis zum Monatsende, wie viele Fragen deine Charaktere auf Kosten anderer gestellt haben. Eine KI-Freigabe, die jemand für einen deiner Charaktere erteilt hat, bleibt, bis er sie beendet.',
      ],
      write: 'Für alles andere schreib dem Betreiber, siehe oben.',
    },
    en: {
      title: 'Privacy',
      who: 'Who runs this Fitsune',
      ownComputer: 'This Fitsune runs on your own computer. All data is there.',
      noOperator: 'The operator has not entered a name and an address yet.',
      responsible: 'Fitsune is a program that anybody can run themselves. Whoever is named here is responsible, and nobody else.',
      without: 'Without a login',
      noProfile: 'Fitsune creates no account and no profile. There is no advertising, no visitor statistics and no cookies for them.',
      list: 'The operator can put characters, corporations and alliances on a list of who may enter or is blocked. You can be on it even if you were never here.',
      drafts: 'Your browser itself keeps drafts from the workbench, the fleet and your view settings. They leave it when you save them, share them or have the server calculate with them.',
      address: 'The server keeps your IP address in memory to slow down too many requests. After a restart it is gone. It is never in the database.',
      errors: 'The server writes errors to its log with the time and the kind of page, without the IP address. The operator decides how long the log stays.',
      webServer: 'The web server in front of it logs requests. In the version that comes with Fitsune, it shortens the IP address and leaves out everything after the question mark.',
      library: 'The library collects fits from public losses, also from players who were never here. For this, Fitsune stores the number of the killmail for 60 days, but not whose ship it was. With the number, this can be found on zKillboard.',
      withLogin: 'With a login through EVE',
      password: 'Only EVE sees your password. Fitsune gets a permission from EVE for each character.',
      stores: 'Fitsune stores:', what: 'What', howLong: 'How long',
      rows: [
        ['Name and number of your characters and which ones belong to an account, corporation and alliance', 'until you delete the character or the account'],
        ['The permission from EVE, encrypted', 'until you end it, otherwise until 90 days after your last visit'],
        ['Skills, implants, jump clones, assets and where they are, your ships, access to player structures', 'until you switch it off, otherwise until 90 days after your last visit'],
        ['Your fits, notes, shopping lists, trading places and settings', 'until you delete them'],
        ['Links with which you share a fit', '30 days'],
        ['Groups, roles, doctrines, what you share there and which circles of others you have opened or hidden; what you have declined in the group of your corporation or alliance', 'until you leave or they are deleted; what you have declined until you switch it on again or delete the character; what you have opened or hidden until the circle or your account is deleted; the log of a group 12 months'],
        ['Bans and invitations in a group: name and number of the character, corporation or alliance, and who set them', 'until the lead or a moderator lifts them or the group is deleted, even if the account of the banned character is deleted; the log of the group keeps the name for up to 12 months, also after the end of the ban or invitation and after the account is deleted'],
        ['Sessions with browser and operating system, for example “Firefox, Windows”', '14 days without a visit, at most 90 days'],
        ['Events such as a login or a new main character, only kind and time', '90 days'],
        ['Questions to the adviser and answers', '90 days'],
        ['Your own AI key, encrypted', 'until you delete it, otherwise until 90 days after your last visit'],
        ['Whose AI shares you have refused', 'until you withdraw it, at most as long as both accounts'],
        ['AI shares: for whom, from which character, and when somebody changed them', 'until 12 months after their end, at most as long as the account that gave them'],
        ['Who may enter or is blocked: name and number of the character, corporation or alliance and a note by the operator', 'until the operator removes the entry, even if the account is deleted'],
        ['The whole account', 'until you delete it, otherwise until 24 months after your last visit'],
      ],
      cookies: 'The login needs two cookies: one while you are logging in at EVE, and one for the session. A third one with the name “sprache” exists without a login, too: for one year it remembers the language you have chosen, and nothing else. A fourth one with the name “design” remembers in the same way the look that you or the link of another site has chosen. There is a fifth one only if a login is refused and data of yours is still here: with it you can have the data deleted for 5 minutes. A sixth one brings you back to the page from which you log in again, for 10 minutes at most. Fitsune sets no others.',
      failed: 'If a request to EVE fails for one of your characters, the number of that character is in the log of the server, with the reason.',
      others: 'Other players see what you share in a group, and the name of your character in the groups it takes part in. In the group of your corporation it takes part automatically, in all others only if you want it. Where it takes part, FCs also see which fits it can fly. You can switch both off on the page “Groups”. If it only reads, nobody sees that. The lead and moderators of a group can ban any character, even one that was never here. Whoever has a shared link sees the fit in it.',
      receivers: 'Who gets data',
      eve: ['EVE Online (Fenris Creations, Iceland):', 'The server asks there for your characters, for prices and markets, and writes fits into the game when you click. EVE sees the address of the server and your permission.'],
      images: ['images.evetech.net, also from EVE:', 'Your browser loads pictures of ships and parts there itself. EVE sees your IP address and which picture you load.'],
      zkill: ['zKillboard:', 'The server loads public losses. If you paste a link to a killmail, it asks there for exactly that one. zKillboard does not learn who you are.'],
      youtube: ['YouTube (Google):', 'If you paste a link to a video, the server asks for its description. YouTube does not learn who you are.'],
      ai: ['An AI, only if you switch on the adviser:', (providers) => `depending on the key ${providers}. You read what exactly goes there and what happens to it before you agree, and afterwards on the page “Account”.`],
      nobodyElse: 'Apart from that, Fitsune sends your data to nobody.',
      hoster: 'The server itself can be at a hosting company that keeps it running for the operator.',
      backups: 'Backups',
      backupTexts: [
        'Fitsune backs up its database every day. What you delete usually stays in old backups for about four more weeks. If Fitsune was off for a while or the database is new, it can take longer.',
        'The operator can keep copies in another place, also with another provider. Fitsune can encrypt them for this, and then only whoever has the private key can open them. The operator decides how long they stay there.',
        'If the operator has to restore a backup, data that was thought deleted is back, and the operator has to delete it again. The database from before stays next to it until the operator deletes it.',
      ],
      yours: 'View, take along, delete',
      yoursTexts: [
        'On the page “Account” you download everything about your account as a file, end sessions and delete your account.',
        'On the page “Crew” you switch off single permissions and end all of them at EVE.',
        'If you delete your account, the number of questions your characters asked at the expense of others stays until the end of the month. An AI share that somebody gave to one of your characters stays until they end it.',
      ],
      write: 'For everything else, write to the operator, see above.',
    },
  });
</script>

<script lang="ts">
  import { PROVIDERS } from '../../lib/advisor/explain.ts';
  import { GRANT } from '../../lib/grant.ts';

  let { data }: { data: { operator: { name: string | null; contact: string | null }; local: boolean; zkill: boolean; youtube: boolean } } = $props();

  const providers = Object.values(PROVIDERS).map(({ name }) => name).join(', ');
</script>

<svelte:head>
  <title>{TEXTS.title} – Fitsune</title>
</svelte:head>

{#snippet receiver([who, what]: string[])}<li><strong>{who}</strong> {what}</li>{/snippet}

<article>
  <h1>{TEXTS.title}</h1>

  <h2>{TEXTS.who}</h2>
  {#if data.operator.name || data.operator.contact}
    <address>
      {#if data.operator.name}{data.operator.name}<br />{/if}
      {data.operator.contact ?? ''}
    </address>
  {:else}
    <p>{data.local ? TEXTS.ownComputer : TEXTS.noOperator}</p>
  {/if}
  <p>{TEXTS.responsible}</p>

  <h2>{TEXTS.without}</h2>
  <ul>
    <li>{TEXTS.noProfile}</li>
    <li>{TEXTS.list}</li>
    <li>{TEXTS.drafts}</li>
    <li>{TEXTS.address}</li>
    <li>{TEXTS.errors}{#if !data.local}{' '}{TEXTS.webServer}{/if}</li>
    <li>{TEXTS.library}</li>
  </ul>

  <h2>{TEXTS.withLogin}</h2>
  <p>{TEXTS.password} {GRANT.login}</p>
  <p>{TEXTS.stores}</p>
  <table>
    <thead><tr><th scope="col">{TEXTS.what}</th><th scope="col">{TEXTS.howLong}</th></tr></thead>
    <tbody>
      {#each TEXTS.rows as [what, howLong] (what)}<tr><td>{what}</td><td>{howLong}</td></tr>{/each}
    </tbody>
  </table>
  <p>{TEXTS.cookies}</p>
  <p>{TEXTS.failed}</p>
  <p>{TEXTS.others}</p>

  <h2>{TEXTS.receivers}</h2>
  <ul>
    {@render receiver(TEXTS.eve)}
    {@render receiver(TEXTS.images)}
    {#if data.zkill}{@render receiver(TEXTS.zkill)}{/if}
    {#if data.youtube}{@render receiver(TEXTS.youtube)}{/if}
    {@render receiver([TEXTS.ai[0], TEXTS.ai[1](providers)])}
  </ul>
  <p>{TEXTS.nobodyElse}{#if !data.local}{' '}{TEXTS.hoster}{/if}</p>

  <h2>{TEXTS.backups}</h2>
  {#each TEXTS.backupTexts as text (text)}<p>{text}</p>{/each}

  <h2>{TEXTS.yours}</h2>
  <ul>
    {#each TEXTS.yoursTexts as text (text)}<li>{text}</li>{/each}
    {#if data.operator.contact}<li>{TEXTS.write}</li>{/if}
  </ul>
</article>

<style>
  article {
    max-width: 85ch;
    padding-bottom: 24px;
  }

  address {
    font-style: normal;
    white-space: pre-line;
    overflow-wrap: anywhere;
  }

  li {
    margin-bottom: 6px;
  }

  table {
    border-collapse: collapse;
  }

  th,
  td {
    padding: 6px 12px 6px 0;
    text-align: left;
    vertical-align: top;
    border-bottom: 1px solid var(--line);
  }

  td:last-child {
    width: 40%;
  }
</style>
