import './css/work.css';
import { toBulletItems } from './toBulletItems';
import { useEffect, useState } from 'react';

function formatMonthYear(value) {
    if (!value) return '';

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);

    return new Intl.DateTimeFormat('en-US', {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC'
    }).format(date);
}

function formatDateRange(startDate, endDate) {
    const start = formatMonthYear(startDate);
    const end = formatMonthYear(endDate);

    if (!start && !end) return '';
    if (start && !end) return start + ' - Present';
    if (!start) return end;
    return start + ' - ' + end;
}

function WorkExperience() {
    const [work, setWork] = useState([]);

    useEffect(() => {
        fetch('/data/work.json')
            .then((response) => {
                if (!response.ok) throw new Error(`Failed to load work: ${response.status}`);
                return response.json();
            })
            .then(setWork)
            .catch((error) => console.error(error));
    }, []);

    return(
        <>
        <div className='title'>
            <h3>My Work Experience</h3>
        </div>
        <div className="work-container">
            <div className="experience-section">
                {work.map((work, index) => (
                    <div className='experience-card' key={index}>
                        <h2>{work.company}</h2>
                        <p className='work-position'>{work.position}</p>
                        <p className='work-description'>{work.description}</p>
                        <ul>
                            {toBulletItems(work.highlights).map((detail, i) => (
                                <li key={i}>{detail}</li>
                            ))}
                        </ul>
                        <div className='work-footer'>
                            <p className='work-location'>{work.location}</p>
                            {formatDateRange(work['start date'], work['end date']) && (
                                <p className='work-dates'>
                                    {formatDateRange(work['start date'], work['end date'])}
                                </p>
                            )}
                        </div>
                    </div>
                ))}
            </div>
        </div>
        </>
    );
}

export default WorkExperience;


