/** Repeat the queue exercise across a real read_file step against garden.txt. */
import exercise from "./drive-queue-native.mjs";
export default async function (context) {
  await exercise(context, true);
}
