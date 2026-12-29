export function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '—';
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

export function formatCount(value: number | null | undefined): string {
  return new Intl.NumberFormat('fr-FR').format(value ?? 0);
}

export function entityTypeLabel(type: string): string {
  switch (type) {
    case 'genre':
      return 'Genre';
    case 'artist':
      return 'Artiste';
    case 'album':
      return 'Album';
    case 'track':
      return 'Piste';
    default:
      return type;
  }
}
