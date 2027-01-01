import { LogOutIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getCurrentUser } from "@/lib/auth";
import { signOut } from "@/lib/actions/auth";

export async function UserMenu() {
  const user = await getCurrentUser();
  return (
    <div className="flex items-center gap-2 md:flex-col md:items-stretch">
      <p
        className="text-muted-foreground truncate px-3 text-xs"
        title={user.email ?? ""}
      >
        {user.email}
      </p>
      <form action={signOut}>
        <Button
          type="submit"
          variant="ghost"
          size="sm"
          className="w-full justify-start"
        >
          <LogOutIcon />
          <span className="hidden sm:inline">Sign out</span>
        </Button>
      </form>
    </div>
  );
}
