import { RowsOf } from "../settings/rows";
import { TeamPage as Team } from "../settings/TeamPage";
import { PageMenu, WallPage, useWallNav } from "./parts";

export function TeamPage() {
  const { place, go } = useWallNav();
  return (
    <WallPage>
      <RowsOf>
        <Team
          scope="team"
          wall={{
            adding: place.sub === "add-project",
            add: () => go({ page: "team", sub: "add-project" }),
            menu: (items) => <PageMenu label="More for Team" items={items} />,
          }}
        />
      </RowsOf>
    </WallPage>
  );
}
