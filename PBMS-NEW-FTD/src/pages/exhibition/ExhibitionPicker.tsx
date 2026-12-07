import { useEffect, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { FiFlag } from "react-icons/fi";
import Combobox from "../../ui/Combobox";
import { Card, EmptyState, PageHeader, SkeletonRows } from "../../ui/Page";
import { EXPO, STATUS, useResource, type ExpoListRow } from "./api";

/**
 * A page that works on one exhibition at a time (its stock, its expenses):
 * choose the exhibition at the top. Open ones come first.
 */
const ExhibitionPicker = ({ title, description, children }: { title: string; description: string; children: (e: ExpoListRow) => ReactNode }) => {
  const [params, setParams] = useSearchParams();
  const { data, loading } = useResource<{ rows: ExpoListRow[] }>(EXPO.list);
  const rows = [...(data?.rows ?? [])].sort((a, b) => (a.status === b.status ? 0 : a.status === "ACTIVE" ? -1 : b.status === "ACTIVE" ? 1 : a.status === "PLANNED" ? -1 : 1));
  const [id, setId] = useState(params.get("exhibition") ?? "");
  useEffect(() => {
    if (!id && rows.length) setId(String(rows[0].id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);
  useEffect(() => {
    if (id && params.get("exhibition") !== id) setParams({ exhibition: id }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  const current = rows.find((r) => String(r.id) === id);

  return (
    <div className="mx-auto max-w-7xl font-inter">
      <PageHeader
        title={title}
        description={description}
        actions={
          <Combobox
            label="Exhibition"
            hideLabel
            className="w-72"
            value={id}
            onChange={setId}
            options={rows.map((r) => ({ value: String(r.id), label: r.name, hint: STATUS[r.status].label }))}
            placeholder="Choose an exhibition"
          />
        }
      />
      {loading && !data ? (
        <Card>
          <SkeletonRows rows={5} />
        </Card>
      ) : !rows.length ? (
        <Card>
          <EmptyState icon={<FiFlag className="h-5 w-5" />} title="No exhibitions yet" action={<Link to="/exhibitions" className="text-brand-text">Create one</Link>} />
        </Card>
      ) : current ? (
        <>
          <p className="m-0 mb-3 text-sm text-brand-muted">
            <Link to={`/exhibitions/${current.id}`} className="font-medium text-brand-text">
              {current.name}
            </Link>{" "}
            · {STATUS[current.status].label}
          </p>
          <div key={current.id}>{children(current)}</div>
        </>
      ) : (
        <Card>
          <EmptyState title="Choose an exhibition" />
        </Card>
      )}
    </div>
  );
};

export default ExhibitionPicker;
