import { Outlet, Link, useLocation } from "react-router-dom";
import { cn } from "../lib/utils";
import {
  Compass,
  LayoutDashboard,
  PlusCircle,
  ClipboardCheck,
  History,
  FileText,
  Settings,
  Sliders,
} from "lucide-react";
import { ThemeToggle } from "./ThemeToggle";

const navigation = [
  { name: "開始使用", href: "/", icon: Compass },
  { name: "提案驗收", href: "/proposal", icon: ClipboardCheck },
  { name: "專案管理", href: "/dashboard", icon: LayoutDashboard },
  { name: "進階驗收", href: "/new", icon: PlusCircle },
  { name: "規則範本", href: "/profiles", icon: Sliders },
  { name: "歷史報告", href: "/history", icon: History },
  { name: "設定", href: "/settings", icon: Settings },
];

export default function Layout() {
  const location = useLocation();

  return (
    <div className="min-h-screen bg-background">
      {/* Sidebar */}
      <aside className="border-b bg-card lg:fixed lg:inset-y-0 lg:left-0 lg:z-50 lg:w-64 lg:border-r">
        <div className="flex h-16 items-center justify-between border-b px-6">
          <div className="flex items-center">
            <FileText className="h-6 w-6 text-primary" />
            <span className="ml-2 text-lg font-semibold">GCC Milestone</span>
          </div>
          <ThemeToggle />
        </div>
        <nav className="flex flex-wrap gap-1 p-2 lg:block lg:space-y-1 lg:p-4">
          {navigation.map((item) => {
            const isActive =
              item.href === "/"
                ? location.pathname === "/" || location.pathname === "/demo"
                : location.pathname.startsWith(item.href);
            return (
              <Link
                key={item.name}
                to={item.href}
                className={cn(
                  "flex items-center rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  isActive
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                )}
              >
                <item.icon className="mr-3 h-5 w-5" />
                {item.name}
              </Link>
            );
          })}
        </nav>
      </aside>

      {/* Main content */}
      <main className="lg:pl-64">
        <div className="p-4 md:p-8">
          <Outlet />
        </div>
      </main>
    </div>
  );
}

/*
__ai_context__
本组件为应用全局 Side Navigation Sidebar 布局，包括 Logo，主题切换以及路由插槽。
*/

// [For Future AI]
// 1. Key assumptions made:
//    - Navigation items match existing react-router Route paths.
// 2. Potential edge cases to watch:
//    - Active link state styling matches theme accent / primary colors.
// 3. Dependencies on other modules:
//    - Uses react-router-dom and lucide-react icons.
