-- The app role cannot read or change the queue. It can only add one of the known jobs through this function.
create function enqueue_job(p_task text, p_payload json, p_run_at timestamptz, p_key text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_task not in ('run_step', 'deliver', 'reconcile') then
    raise exception 'unknown task %', p_task;
  end if;
  perform graphile_worker.add_job(p_task, p_payload, run_at => p_run_at, job_key => p_key, max_attempts => 1, job_key_mode => 'replace');
end $$;
revoke all on function enqueue_job(text, json, timestamptz, text) from public;
grant execute on function enqueue_job(text, json, timestamptz, text) to realtoros_app;
