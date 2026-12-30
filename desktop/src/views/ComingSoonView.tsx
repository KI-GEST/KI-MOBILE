export function ComingSoonView({ title }: { title: string }) {
  return (
    <section className="card coming-soon">
      <h1>{title}</h1>
      <p className="muted">Cette section sera disponible dans une prochaine version.</p>
    </section>
  );
}
