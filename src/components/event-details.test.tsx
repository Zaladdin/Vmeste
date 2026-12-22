import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  sampleTrip,
  type StoredDocument,
  type Trip,
  type TripEvent,
} from "@/lib/model";
import { AddMenu } from "./add-menu";
import { EventDetails } from "./event-details";

const noop = () => undefined;
const [flight, hotel, walk] = sampleTrip.events;
const file = {
  id: "d",
  tripId: sampleTrip.id,
  eventIds: [flight.id],
  name: "ticket.pdf",
} as StoredDocument;
const html = (event: TripEvent, trip: Trip = sampleTrip) =>
  renderToStaticMarkup(
    <EventDetails
      trip={trip}
      event={event}
      documents={[file]}
      onOpenDocument={async () => undefined}
      onManageFiles={noop}
      onAttach={async () => undefined}
      onEdit={noop}
      onClose={noop}
    />,
  );

describe("the event screen", () => {
  it("shows both ends of a flight with their cities and the ticket", () => {
    const text = html(flight);
    for (const part of ["09:30", "11:40", "Баку", "Стамбул", "ticket.pdf"])
      expect(text).toContain(part);
    expect(text).toContain("В пути".toLowerCase());
    // The zone's city is the route's city: no need to repeat it.
    expect(text).not.toContain("время: Баку");
  });
  it("is for reading: no form fields, one button to change it", () => {
    const text = html(hotel);
    expect(text).not.toMatch(/<(input(?! type="file")|select|textarea)/);
    expect(text).toContain("Изменить");
    expect(text).toContain("5 ночей");
    expect(text).toContain("google.com/maps");
  });
  it("offers to attach a file and says who takes part", () => {
    const text = html({ ...walk, memberIds: [], location: "", details: "" });
    expect(text).toContain("Прикрепить билет или бронь");
    expect(text).toContain("Для всех");
    expect(text).not.toContain("Заметки");
    expect(text).not.toContain("google.com/maps");
    expect(html(flight)).toContain("Анна");
  });
});

describe("the add menu", () => {
  it("offers files, every kind of event, a person and an expense", () => {
    const text = renderToStaticMarkup(
      <AddMenu
        date="2027-05-11"
        busy={false}
        onFiles={noop}
        onEvent={noop}
        onPerson={noop}
        onExpense={noop}
        onClose={noop}
      />,
    );
    for (const item of [
      "Загрузить билет или бронь",
      "11 мая",
      "Перелёт",
      "Поезд или автобус",
      "Жильё",
      "Место",
      "Человек",
      "Расход",
    ])
      expect(text).toContain(item);
  });
});
