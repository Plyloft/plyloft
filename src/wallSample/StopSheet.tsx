import { WallButton, WallSheet } from "../components/wall";

/** A question over the Wall: its own view, with its own filled button. */
export function StopSheet({ onClose }: { onClose: () => void }) {
  return (
    <WallSheet
      title="Stop the team?"
      lede="The four chats stop where they are. What they have written stays in their copies."
      size="confirm"
      onClose={onClose}
      actions={
        <>
          <WallButton look="quiet" onClick={onClose}>
            Keep going
          </WallButton>
          <WallButton look="main" onClick={onClose}>
            Stop the team
          </WallButton>
        </>
      }
    />
  );
}
