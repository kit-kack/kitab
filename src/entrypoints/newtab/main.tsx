import ReactDOM from "react-dom/client";

import "./style.css";
import { ThemeApp } from "./ThemeApp";
import { Provider } from "jotai";
import { store } from "@/utils/jotai";
import { loadGitRepoConf } from "@/utils/git-repo-action";
import { notifications } from "@mantine/notifications";

loadGitRepoConf().catch((err) => {
  console.error("[kitab] 加载远程配置失败", err);
  notifications.show({
    color: "red",
    title: "数据同步失败",
    message: err instanceof Error ? err.message : String(err),
  });
});

ReactDOM.createRoot(document.getElementById("app")!).render(
  // <React.StrictMode>
  <Provider store={store}>
    <ThemeApp />
  </Provider>
);
