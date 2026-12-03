"""Keep trained feature positions stable when provider records are reordered."""
def ordered_snapshot(data,predictor_order=None):
    series=data['series'];ids=[s['id'] for s in series]
    if len(ids)!=len(set(ids)):raise ValueError('Duplicate model indicator IDs')
    if predictor_order and len(predictor_order)==len(ids) and set(predictor_order)==set(ids):
        lookup={s['id']:s for s in series}
        return {**data,'series':[lookup[key] for key in predictor_order]}
    # Additions/removals must remain visible to specification/rebuild checks.
    return data
