export interface DiffPart {
  type: 'same' | 'added' | 'removed';
  text: string;
}

const MAX_CELLS = 9_000_000;

/**
 * Différence mot à mot entre deux versions, ou `null` si le texte est trop long
 * pour être comparé sans bloquer la page.
 */
export function diffWords(avant: string, apres: string): DiffPart[] | null {
  const a = avant.match(/\s*\S+/g) ?? [];
  const b = apres.match(/\s*\S+/g) ?? [];
  const cle = (mot: string) => mot.trim();

  let debut = 0;
  while (debut < a.length && debut < b.length && cle(a[debut]) === cle(b[debut])) debut++;
  let fin = 0;
  while (
    fin < a.length - debut &&
    fin < b.length - debut &&
    cle(a[a.length - 1 - fin]) === cle(b[b.length - 1 - fin])
  )
    fin++;

  const n = a.length - debut - fin;
  const m = b.length - debut - fin;
  if ((n + 1) * (m + 1) > MAX_CELLS || n > 65_000 || m > 65_000) return null;

  // Plus longue sous-suite commune, sur la seule partie qui diffère.
  const large = m + 1;
  const longueur = new Uint16Array((n + 1) * large);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      longueur[i * large + j] =
        cle(a[debut + i]) === cle(b[debut + j])
          ? longueur[(i + 1) * large + j + 1] + 1
          : Math.max(longueur[(i + 1) * large + j], longueur[i * large + j + 1]);
    }
  }

  const parts: DiffPart[] = [];
  const ajouter = (type: DiffPart['type'], text: string) => {
    const derniere = parts.at(-1);
    if (derniere?.type === type) derniere.text += text;
    else if (text) parts.push({ type, text });
  };
  ajouter('same', b.slice(0, debut).join(''));
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && cle(a[debut + i]) === cle(b[debut + j])) {
      ajouter('same', b[debut + j]);
      i++;
      j++;
    } else if (i < n && (j === m || longueur[(i + 1) * large + j] >= longueur[i * large + j + 1])) {
      ajouter('removed', a[debut + i++]);
    } else {
      ajouter('added', b[debut + j++]);
    }
  }
  ajouter('same', b.slice(b.length - fin).join(''));
  return parts;
}
