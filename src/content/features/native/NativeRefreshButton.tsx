import { RefreshCw } from "lucide-react";
import { useRefraction } from "@/content/liquidGlass";

export function NativeRefreshButton({
  loading,
  reload,
}: {
  loading: boolean;
  reload: () => Promise<void>;
}) {
  const ref = useRefraction<HTMLButtonElement>(10);
  return (
    <button
      ref={ref}
      className="native-icon-button cp-refract"
      type="button"
      onClick={() => void reload()}
      disabled={loading}
      aria-label="Refresh CourseView"
      title="Refresh"
    >
      <RefreshCw size={15} className={loading ? "spin" : undefined} />
    </button>
  );
}

