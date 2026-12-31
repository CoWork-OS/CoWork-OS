/** Beside a button that sends something: which GitHub account it goes out as. */
export function SendsAs({ account, id }: { account: string; id?: string }) {
  if (!account) return null;
  return (
    <span id={id} className="prr-quiet" title="The active account of the GitHub CLI">
      Sends as {account}
    </span>
  );
}
