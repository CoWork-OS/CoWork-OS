import { useReview } from "./review-context";

/** Beside a button that sends something: which account it goes out as. */
export function SendsAs({ account, id }: { account: string; id?: string }) {
  const { words } = useReview();
  if (!account) return null;
  return (
    <span id={id} className="prr-quiet" title={`The active account of the ${words.name} CLI`}>
      Sends as {account}
    </span>
  );
}
