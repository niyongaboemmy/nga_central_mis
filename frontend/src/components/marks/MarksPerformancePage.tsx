import React from "react";
import { Link } from "react-router-dom";
import { ArrowRight, TrendingUp } from "lucide-react";
import { accent, surface } from "../../design/surfaces";

/** Marks > Performance: the next dashboard of the Marks menu (not built yet). */
const MarksPerformancePage: React.FC = () => (
  <div className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6">
    <p className={`text-xs font-semibold uppercase tracking-wide ${accent.text}`}>Marks</p>
    <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white sm:text-3xl">Performance</h1>
    <section className={`${surface.card} mt-5 p-8 text-center`}>
      <span className={`mx-auto grid h-12 w-12 place-items-center rounded-2xl ${accent.soft}`}>
        <TrendingUp className="h-6 w-6" aria-hidden />
      </span>
      <p className="mt-4 font-semibold text-gray-900 dark:text-white">The performance dashboard is next</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-gray-600 dark:text-gray-300">
        Averages, pass rates and trends per subject, class and report card category will show here. For now, see how far marks recording has come.
      </p>
      <Link to="/marks/completion" className={`mt-5 inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold ${accent.solid}`}>
        Recording completion <ArrowRight className="h-4 w-4" aria-hidden />
      </Link>
    </section>
  </div>
);

export default MarksPerformancePage;
