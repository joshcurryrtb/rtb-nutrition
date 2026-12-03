# Liz nutrition dashboard

Coach Liz's plan builder: consults, recipe library, plan builder, member share page.

- Live: https://joshcurryrtb.github.io/rtb-nutrition/ (public repo joshcurryrtb/rtb-nutrition, deployed by `tools/deploy.sh`)
- Database: Supabase lilmmmxgoprrvsnrzppb. Setup + starter library: paste `supabase/RUN_ME_liz_dashboard.sql` into the SQL editor once.
- New tables only (nutrition_foods, nutrition_lib_recipes, nutrition_clients, nutrition_consults, nutrition_plans, nutrition_lib_files). Staff only via is_staff(). Member share link uses the nutrition_shared_plan(token) function.
- Practice mode (browser only, no database): add `?practice=1` to the URL.
- Rebuild the starter library: `python3 tools/build_seed.py && python3 tools/build_run_me.py`.
- seed.json is never published (Liz's recipes stay private).
