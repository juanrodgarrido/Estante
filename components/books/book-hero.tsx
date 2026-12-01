// Encabezado de la ficha. Lo comparten la ficha completa y su vista previa para que nada salte.
export function BookHero({
  cover,
  title,
  subtitle,
  authors,
  year,
}: {
  cover: React.ReactNode;
  title: string;
  subtitle?: string;
  authors: string[];
  /** Solo en la vista previa: la ficha completa da la fecha en los detalles. */
  year?: string;
}) {
  return (
    <div className="flex flex-col items-center text-center">
      {cover}
      <h2 className="font-display mt-6 text-balance text-3xl font-semibold leading-tight">{title}</h2>
      {subtitle ? <p className="mt-1 text-pretty text-lg text-muted-foreground">{subtitle}</p> : null}
      {authors.length > 0 ? <p className="mt-2 text-base font-medium">{authors.join(", ")}</p> : null}
      {year ? <p className="mt-1 text-sm text-muted-foreground">{year}</p> : null}
    </div>
  );
}

export function BookHeroSkeleton() {
  return (
    <div aria-hidden className="flex animate-pulse flex-col items-center">
      <div className="aspect-[2/3] w-48 rounded-cover bg-muted" />
      <div className="mt-6 h-8 w-3/4 rounded bg-muted" />
      <div className="mt-3 h-5 w-1/2 rounded bg-muted" />
    </div>
  );
}
