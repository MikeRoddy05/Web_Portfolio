import './css/about.css';
import { useEffect, useState } from 'react';

function AbMe() {
    const [aboutMe, setAboutMe] = useState(null);

    useEffect(() => {
        fetch('/data/about-me.json')
            .then((response) => {
                if (!response.ok) throw new Error('Failed to load about-me data: ' + response.status);
                return response.json();
            })
            .then((data) => {
                const record = Array.isArray(data) ? data[0] : data;
                setAboutMe(record || null);
            })
            .catch((error) => console.error(error));
    }, []);

    const paragraphs = typeof aboutMe?.description === 'string'
        ? aboutMe.description
            .split(/\r?\n[ \t]*\r?\n+/)
            .map((paragraph) => paragraph.trim())
            .filter(Boolean)
        : [];

    return (
        <>
            <div className="title">
                <h3>About Me</h3>
            </div>
            <div className='ab-me-content'>
                {aboutMe?.photo && (
                    <div className='ab-me-photo'>
                        <img src={aboutMe.photo} alt="Michael Roddy" />
                    </div>
                )}
                <div className="ab-me-text">
                    {paragraphs.map((paragraph, index) => (
                        <p key={index}>{paragraph}</p>
                    ))}
                </div>
            </div>
        </>
    );
}

export default AbMe;
