import { SarvamDubbingService } from './sarvam-dubbing.service';

describe('SarvamDubbingService', () => {
  const service = new SarvamDubbingService();
  let key: string | undefined;

  beforeEach(() => {
    key = process.env.SARVAM_API_KEY;
    process.env.SARVAM_API_KEY = 'test-key';
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (key === undefined) delete process.env.SARVAM_API_KEY;
    else process.env.SARVAM_API_KEY = key;
  });

  it('creates a cloned-voice job, uploads the original bytes, starts, and reads exports', async () => {
    const uploadUrl = 'https://api.sarvam.ai/dubbing/uploads/dub_1?sig=test';
    const videoUrl = 'https://api.sarvam.ai/dubbing/exports/dub_1/hi-IN/video?sig=test';
    const fetchSpy = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ data: { job_id: 'dub_1', upload_url: uploadUrl } }))
      .mockResolvedValueOnce(new Response(null, { status: 201 }))
      .mockResolvedValueOnce(Response.json({ data: { status: 'processing' } }))
      .mockResolvedValueOnce(Response.json({ data: { status: 'completed', progress: 100 } }))
      .mockResolvedValueOnce(Response.json({ data: { exports: [
        { target_language: 'hi-IN', export_type: 'video', status: 'completed', download_url: videoUrl },
        { target_language: 'hi-IN', export_type: 'audio', status: 'failed' },
        { target_language: 'ta-IN', export_type: 'srt', status: 'completed', download_url: videoUrl },
      ] } }));

    const job = await service.create('en-IN', 'hi-IN', 2, 'source.mp4');
    const body = new Uint8Array([1, 2, 3]);
    await service.upload(job.uploadUrl, { body, bytes: body.byteLength }, 'video/mp4', new AbortController().signal);
    await service.start(job.id);
    expect(await service.status(job.id)).toMatchObject({ status: 'completed', progress: 100 });
    expect(await service.exports(job.id, 'hi-IN')).toEqual({
      pending: true,
      downloads: [{ format: 'video', url: videoUrl }],
    });

    const [createUrl, create] = fetchSpy.mock.calls[0];
    expect(createUrl).toBe('https://api.sarvam.ai/dubbing/jobs');
    expect(new Headers(create?.headers).get('api-subscription-key')).toBe('test-key');
    expect(JSON.parse(String(create?.body))).toEqual({
      src_lang: 'en-IN',
      target_langs: ['hi-IN'],
      voice_cloning: true,
      disable_watermark: true,
      num_speakers: 2,
      export_options: ['video', 'audio', 'srt'],
      job_name: 'source.mp4',
    });
    const [signedUpload, upload] = fetchSpy.mock.calls[1];
    expect(String(signedUpload)).toBe(uploadUrl);
    expect(upload).toMatchObject({ method: 'PUT', body, redirect: 'error' });
    const headers = new Headers(upload?.headers);
    expect(headers.get('api-subscription-key')).toBeNull();
    expect(headers.get('x-ms-blob-type')).toBe('BlockBlob');
    expect(headers.get('content-length')).toBe('3');
    expect(fetchSpy.mock.calls[2][0]).toBe('https://api.sarvam.ai/dubbing/jobs/dub_1/start');
  });

  it('reports the missing key before making a provider request', async () => {
    delete process.env.SARVAM_API_KEY;
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    await expect(service.create('en-IN', 'hi-IN', 1, 'source.mp4')).rejects.toThrow('SARVAM_API_KEY');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('accepts the Sarvam S3 upload without sending provider credentials or Azure headers', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null));
    await service.upload(
      'https://saas-prod-studio-app.s3.amazonaws.com/dub.mp4?X-Amz-Signature=test',
      { body: new Uint8Array([1]), bytes: 1 },
      'video/mp4',
      new AbortController().signal,
    );
    const headers = new Headers(fetchSpy.mock.calls[0][1]?.headers);
    expect(headers.has('api-subscription-key')).toBe(false);
    expect(headers.has('x-ms-blob-type')).toBe(false);
    await expect(service.upload(
      'https://other-bucket.s3.amazonaws.com/dub.mp4',
      { body: new Uint8Array([1]), bytes: 1 },
      'video/mp4',
      new AbortController().signal,
    )).rejects.toThrow('unexpected upload address');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
