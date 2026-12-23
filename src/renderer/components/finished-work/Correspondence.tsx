// The text download is assembled from the same material as the preview.
const subject = "Delivery quote for the stock on hold";
const message = [
  "Hi Filipa,",
  "Thanks for setting the linen and buttons aside until Friday. Could you send me the delivered price by noon on Thursday?",
  "I make it €228 for four rolls of linen and three boxes of buttons. Please show delivery and any other charges separately so I can check the total with our director.",
  "Please wait for my written confirmation before charging or shipping. If you haven’t heard from me by Friday, you can release the stock.",
  "Thanks again,\nRita",
];

export const emailText = ["Subject: " + subject, ...message].join("\n\n");

export function Email() {
  return (
    <article className="fw-email">
      <h4>{subject}</h4>
      <p className="fw-recipient">To Filipa · Draft</p>
      {message.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </article>
  );
}

const records = [
  {
    day: "Saturday",
    seats: [
      [10, 9],
      [11, 10],
      [10, 10],
      [11, 10],
    ],
  },
  {
    day: "Thursday",
    seats: [
      [12, 8],
      [11, 7],
      [12, 9],
      [11, 8],
    ],
  },
];
const survey =
  "We emailed 96 members after the pilot. Asked which evening they would prefer next month, 28 chose Thursday and 12 chose Saturday. The other 56 did not reply. Replies were anonymous, so we can’t match preferences to visits.";
const finding =
  "Keep the print workshop on Saturday. Over four sessions on each night, Saturday filled seven more seats.";
const attendance =
  "Saturday filled 39 of 48 seats (81%). Thursday filled 32 of 48 (67%), even though it drew four more bookings.";
const alternative =
  "Thursday has a case. It drew 46 bookings and won 28 of 40 survey replies. Fourteen Thursday bookings went unused, compared with three on Saturday. A reminder might recover some of those seats.";
const limits =
  "The two nights covered different techniques. Topic appeal could explain the gap, and most members skipped the survey. These eight sessions can’t isolate the effect of the day.";
const test =
  "Run four matched pairs with the same instructor, topic, capacity and reminder on both nights. Alternate which night goes first. Switch only if Thursday fills more seats overall and wins at least three pairs.";
const source =
  "Four-week pilot · 12 places per session · Booking required. Saturday covered block printing, Thursday covered etching.";

export const researchText = [
  "# When should we run the print workshop?",
  "Print room · Fictional pilot and records",
  finding,
  attendance + " [Attendance records](#booking-ledger-and-sign-in-sheets)",
  alternative + " [Bookings](#booking-ledger-and-sign-in-sheets) · [Survey](#member-survey)",
  limits,
  test,
  "## Booking ledger and sign-in sheets",
  source,
  ...records.map(
    ({ day, seats }) =>
      day +
      " (booked / attended)\n" +
      seats
        .map(
          ([booked, attended], week) => "- Week " + (week + 1) + " — " + booked + " / " + attended,
        )
        .join("\n"),
  ),
  "## Member survey",
  survey,
].join("\n\n");

export function Research() {
  return (
    <article className="fw-research">
      <p className="fw-kicker">Print room · Programme decision</p>
      <h4>{finding}</h4>
      <p>{attendance}</p>
      <details>
        <summary>Check the booking ledger and sign-in sheets</summary>
        <table>
          <caption>{source}</caption>
          <thead>
            <tr>
              <th scope="col">Week</th>
              {records.map(({ day }) => (
                <th scope="col" key={day}>
                  {day}
                  <br />
                  Booked / came
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {records[0].seats.map((_, week) => (
              <tr key={week}>
                <th scope="row">{week + 1}</th>
                {records.map(({ day, seats }) => (
                  <td key={day}>{seats[week].join(" / ")}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <p>{alternative}</p>
      <details>
        <summary>Check the member survey</summary>
        <p>{survey}</p>
      </details>
      <p>{limits}</p>
      <h5>What would change the decision</h5>
      <p>{test}</p>
    </article>
  );
}
