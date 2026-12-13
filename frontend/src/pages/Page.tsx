import { Link } from "react-router";

type Props = {
  title: string;
  description?: string;
};

export function Page({ title, description = "Coming soon." }: Props) {
  return (
    <section>
      <h1 className="text-3xl font-bold">{title}</h1>

      <p className="mt-3 text-muted">{description}</p>

      <Link to="/" className="button-secondary mt-6">
        Back to home
      </Link>
    </section>
  );
}
