import { REPO_URL } from '@/lib/site';
import { dayName, daysFrom, GITHUB_TRAFFIC as T } from '@/lib/github-traffic';

const number = (n: number) => n.toLocaleString('en');

function Figure({ name, total, from, perDay }: { name: string; total: number; from: string; perDay: number[] }) {
  const days = daysFrom(T.from, perDay);
  const max = Math.max(1, ...perDay);
  return (
    <div className="min-w-0">
      <h3 className="flex flex-wrap items-baseline gap-x-3">
        <span className="text-4xl font-bold tracking-tight">{number(total)}</span>
        <span className="font-semibold">{name}</span>
      </h3>
      <p className="mt-1 text-muted-foreground">{from}</p>
      {/* The table below holds the same numbers for anyone who can't see or hover the bars. */}
      <div aria-hidden="true" className="mt-6">
        <div className="flex h-32 items-end gap-1.5 border-b border-border">
          {days.map((d, i) => (
            <div key={d.day} className="group relative flex h-full flex-1 items-end justify-center">
              <span className={`pointer-events-none absolute top-0 z-10 hidden whitespace-nowrap rounded-md border border-border bg-overlay px-2 py-1 text-xs shadow-overlay group-hover:block ${i < days.length / 3 ? 'left-0' : i >= (days.length * 2) / 3 ? 'right-0' : ''}`}>
                <strong className="font-semibold">{number(d.count)}</strong> on {d.day}
              </span>
              <span className="block w-full max-w-6 rounded-t bg-primary group-hover:opacity-80" style={{ height: `${(d.count / max) * 100}%` }} />
            </div>
          ))}
        </div>
        <p className="mt-2 flex justify-between text-xs text-muted-foreground"><span>{days[0].day}</span><span>{days.at(-1)!.day}</span></p>
      </div>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-primary">{name} for each day</summary>
        <table className="mt-2 w-full max-w-xs text-left tabular-nums">
          <thead className="text-muted-foreground"><tr><th scope="col" className="py-1 font-medium">Day</th><th scope="col" className="py-1 text-right font-medium">{name}</th></tr></thead>
          <tbody>{days.map((d) => <tr key={d.day} className="border-t border-border"><th scope="row" className="py-1 font-normal">{d.day}</th><td className="py-1 text-right">{number(d.count)}</td></tr>)}</tbody>
        </table>
      </details>
    </div>
  );
}

/** GitHub's own counts for the repository, with what they do and don't say. */
export function GithubFigures() {
  return (
    <section aria-labelledby="github" className="mx-auto w-full max-w-6xl px-4 pt-16 sm:px-6">
      <h2 id="github" className="text-3xl font-bold tracking-tight">On GitHub, {dayName(T.from)} to {dayName(T.to)} {T.to.slice(0, 4)}</h2>
      <p className="mt-3 max-w-2xl text-muted-foreground">
        GitHub’s own counts for the code since it was first put there. They are not users: a clone is a copy of the code, and our own build checks make many of them.
      </p>
      <div className="mt-10 grid grid-cols-1 gap-12 md:grid-cols-2">
        <Figure name="Page views" from={`by ${number(T.views.unique)} different visitors`} {...T.views} />
        <Figure name="Clones" from={`by ${number(T.clones.unique)} different cloners, many of them automated`} {...T.clones} />
      </div>
      <p className="mt-8"><a href={REPO_URL} className="text-primary underline">Look at the code on GitHub</a></p>
    </section>
  );
}
