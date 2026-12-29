/**
 * The boxes to tick of a list of people. Five rows and a half show at most:
 * the cut row tells that the list goes on.
 */
export function PeopleList({ children }: { children: React.ReactNode }) {
  return <div className="flex max-h-62 flex-col overflow-y-auto">{children}</div>;
}
