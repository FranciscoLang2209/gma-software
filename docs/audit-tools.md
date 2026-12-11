# Auditorías financieras de solo lectura

Los scripts contrastan las fuentes privadas con los hechos activos. Usá una
conexión autorizada que permita consultar `app_private`. Guardá los Excel,
la configuración, las huellas específicas y los resultados en un directorio
privado fuera del repositorio.

## Cobertura y colisiones

Para un año seleccionado, la auditoría de cobertura compara las sumas directas
de AUM y Revenue con las bases por cuenta y trimestre. Devuelve recuentos y
huellas por servicio. La auditoría de identidades cuantifica los pares con
colisión al comparar variantes de formato dentro de fuente, namespace y custodio.

```sh
psql -X -v ON_ERROR_STOP=1 -v report_year=2025 -f scripts/audit-profitability-coverage.sql
psql -X -v ON_ERROR_STOP=1 -f scripts/audit-identity-collisions.sql
```

## Conciliación de los libros históricos

El JSON privado de configuración contiene `custodians` con pares `id` y
`code`, las secciones `aum` y `revenue` con `sheet` y `excludedRows`, y
`ref` con el nombre de la hoja de referencias. Replicá la configuración y
las excepciones confirmadas del manifiesto publicado.

```sh
node --conditions=react-server scripts/audit-profitability-sources.ts \
  2025 /privado/AUM.xlsx /privado/REV.xlsx /privado/REF.xlsx /privado/configuracion.json \
  > /privado/alcances.json

psql -X -v ON_ERROR_STOP=1 -v expected_scopes="$(cat /privado/alcances.json)" \
  -f scripts/audit-profitability-sources.sql
```

Se comparan recuentos, sumas exactas, el SHA-256 de cada libro y las huellas por
coordenada, importe y contenido original. La salida contiene recuentos de
coincidencias por fuente.

## Evidencia cruzada de los cuatro Excel

Generá el JSON de huellas desde GMA con la consulta siguiente. Ejecutala en
lectura. En psql, usá el formato `-X -A -t` para guardar solamente el JSON.
La numeración usa el mismo orden que la auditoría de colisiones.

```sql
with collisions as (
 select source,namespace,custodian_id,lower(btrim(value_original)) diagnostic_key,
  array_agg(distinct account_id) accounts
 from app_private.account_identifiers
 where resolution_status='resolved'
 group by 1,2,3,4 having count(distinct account_id)>1
), numbered as (
 select *,row_number() over (order by source,namespace,custodian_id,diagnostic_key collate "C") pair
 from collisions
), hashes as (
 select n.pair,
  array(select md5(lower(regexp_replace(btrim(c.code),'[[:space:]]+',' ','g'))||chr(31)||i.value_original)
   from app_private.account_identifiers i
   where i.account_id=any(n.accounts) and i.source='revenue'
   order by i.value_original collate "C",i.id) revenue_keys,
  array(select distinct md5(i.value_original)
   from app_private.account_identifiers i
   where i.account_id=any(n.accounts) and i.source='aum'
    and i.namespace='Holding Account Number' order by 1) aum_holding_keys
 from numbered n join app_private.custodians c on c.id=n.custodian_id
 where n.source='revenue' and cardinality(n.accounts)=2
)
select coalesce(jsonb_agg(to_jsonb(h) order by h.pair),'[]') from hashes h
where cardinality(h.revenue_keys)=2;
```

```sh
node scripts/audit-workbook-evidence.ts 2025 4 \
  /privado/AUM.xlsx /privado/REV.xlsx /privado/REF.xlsx /privado/MASTER.xlsx \
  /privado/huellas.json
```

La salida documenta respaldo por literal, posibles coincidencias para revisión
y coordenadas de las variantes pendientes. El control de Master compara el
bruto guardado con el producto del balance y la tasa anual dentro de un centavo.
Los scripts leen las fórmulas guardadas como texto, conservan importes ausentes
y solo producen diagnósticos. Las correcciones de identidad requieren evidencia
explícita, revisión y el flujo de publicación autorizado.
