// Petit utilitaire de concurrence limitée : exécute `fn` sur chaque élément
// avec au plus `limit` appels simultanés, en PRÉSERVANT L'ORDRE des résultats
// (utile pour la vérification d'itinéraires : les appels au routeur sont
// indépendants, mais les motifs de rejet doivent rester déterministes).

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const max = Math.max(1, Math.min(limit, items.length));
  const workers = Array.from({ length: max }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]!, i);
    }
  });
  await Promise.all(workers);
  return results;
}
